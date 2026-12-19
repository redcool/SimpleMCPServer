'use strict';
// HTTP 集成回归：真启动 dst/index.js（子进程）＋假 external MCP adapter（stdio）＋假 Unity Bridge（ws）。
// 验证 /rpc 与 MCP 两条路径共用同一分发器：adapter 工具可达、evalEnabled 门控一致、
// 写操作/危险工具被拒、bridge 工具路由一致。
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const WebSocket = require('ws');

const ROOT = path.resolve(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let child, baseUrl, tmpDir, port, logs = '';
let bridgeWs, sessionId;
const extraWs = [];

async function connectBridge(bridgeId, tools) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    if (msg && msg.id && msg.method) {
      let params = {};
      try { params = JSON.parse(msg.paramsJson || '{}'); } catch { /* ignore */ }
      ws.send(JSON.stringify({ id: msg.id, result: { method: msg.method, params } }));
    }
  });
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  ws.send(JSON.stringify({ type: 'register_tools', bridgeId, tools }));
  extraWs.push(ws);
  return ws;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

function parseMcp(text) {
  if (!text) return null;
  const data = text
    .split(/\r?\n/)
    .filter((l) => l.startsWith('data:'))
    .map((l) => l.slice(5).trim())
    .filter(Boolean);
  for (const d of data.reverse()) {
    try { return JSON.parse(d); } catch { /* try previous */ }
  }
  try { return JSON.parse(text); } catch { return null; }
}

async function rpc(method, params) {
  const res = await fetch(baseUrl + '/rpc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return res.json();
}

async function rpcCall(name, args = {}) {
  return rpc('tools/call', { name, arguments: args });
}

async function rpcList() {
  return rpc('tools/list');
}

async function health() {
  const res = await fetch(baseUrl + '/health');
  return res.json();
}

async function waitFor(fn, timeoutMs = 20000, label = 'condition') {
  const deadline = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < deadline) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      lastErr = e;
    }
    await sleep(100);
  }
  throw new Error('timeout waiting for ' + label + (lastErr ? ' (' + lastErr.message + ')' : '') + '\n--- server log ---\n' + logs.slice(-4000));
}

async function mcpPost(body, extraHeaders = {}) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    ...extraHeaders,
  };
  if (sessionId) headers['mcp-session-id'] = sessionId;
  const res = await fetch(baseUrl + '/mcp-stream', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const sid = res.headers.get('mcp-session-id');
  if (sid) sessionId = sid;
  const text = await res.text();
  return { status: res.status, body: parseMcp(text) };
}

before(async () => {
  port = await getFreePort();
  baseUrl = `http://127.0.0.1:${port}`;
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'smcp-it-'));
  const config = {
    ip: '127.0.0.1',
    port,
    encryption: false,
    encryptionKey: '',
    evalEnabled: false,
    allowedIps: ['127.0.0.1', '::1'],
    authToken: '',
    allowedTools: [],
    toolProfiles: { slim: ['bridge.list', 'server.status'] },
    exposeDisconnectedEngineTools: true,
    limits: {
      maxBodyBytes: 1048576,
      maxUploadBytes: 1048576,
      maxPromptChars: 32000,
      maxContextBytes: 262144,
      maxAiConcurrent: 4,
      maxToolArgsBytes: 262144,
    },
    llm: {
      enabled: false,
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-4o',
      temperature: 0.7,
      maxTokens: 1024,
    },
    mcpServers: [
      {
        name: 'fake',
        command: process.execPath,
        args: [path.join(ROOT, 'tests', 'fake_mcp_adapter.mjs')],
        toolsPrefix: 'fake',
        enabled: true,
      },
    ],
    webSearch: {
      order: [],
      region: 'zh-CN',
      serper: { apiKey: '' },
      google: { apiKey: '', cx: '' },
      providerTimeoutMs: 1000,
      cooldownMs: 1000,
    },
    abCacheDir: path.join(tmpDir, 'ab-cache'),
  };
  const configPath = path.join(tmpDir, 'config.json');
  await fsp.writeFile(configPath, JSON.stringify(config, null, 2), 'utf8');

  child = spawn(process.execPath, [path.join(ROOT, 'dist', 'index.js')], {
    cwd: ROOT,
    env: { ...process.env, SIMPLE_MCP_CONFIG: configPath },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => { logs += String(d); });
  child.stderr.on('data', (d) => { logs += String(d); });
  child.on('exit', (code) => { logs += `\n[child exited ${code}]`; });

  await waitFor(async () => {
    const h = await health();
    return h.status === 'ok' && h.adapters.some((a) => a.name === 'fake' && a.enabled);
  }, 25000, 'server + fake adapter ready');

  // 假 Unity Bridge：注册两个工具（editor.eval 用于验证门控，custom.one 用于路由）
  bridgeWs = new WebSocket(`ws://127.0.0.1:${port}`);
  bridgeWs.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    if (msg && msg.id && msg.method) {
      let params = {};
      try { params = JSON.parse(msg.paramsJson || '{}'); } catch { /* ignore */ }
      bridgeWs.send(JSON.stringify({ id: msg.id, result: { method: msg.method, params } }));
    }
  });
  await new Promise((resolve, reject) => {
    bridgeWs.once('open', resolve);
    bridgeWs.once('error', reject);
  });
  bridgeWs.send(JSON.stringify({
    type: 'register_tools',
    bridgeId: 'test-bridge',
    tools: [
      { name: 'editor.eval', description: 'eval fixture', inputSchema: { type: 'object' } },
      { name: 'custom.one', description: 'custom fixture', inputSchema: { type: 'object' } },
    ],
  }));
  await waitFor(async () => (await health()).bridgeConnected === true, 10000, 'fake bridge registered');
});

after(async () => {
  for (const ws of extraWs) { try { ws.close(); } catch { /* ignore */ } }
  try { if (bridgeWs) bridgeWs.close(); } catch { /* ignore */ }
  try { if (child) child.kill(); } catch { /* ignore */ }
  // 给子进程一个退出窗口，随后清理临时目录
  await sleep(300);
  try { await fsp.rm(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

test('/health 报告 adapter、streamSessions，且配置从 SIMPLE_MCP_CONFIG 读取', async () => {
  const h = await health();
  assert.equal(h.status, 'ok');
  assert.equal(typeof h.streamSessions, 'number');
  const fake = h.adapters.find((a) => a.name === 'fake');
  assert.ok(fake && fake.enabled, 'fake adapter connected');
  assert.equal(fake.toolCount, 3);
});

test('/rpc tools/list 隐藏危险工具与 editor.eval；/rpc 能调用 adapter 原始工具（修复路由漂移）', async () => {
  const list = await rpcList();
  const names = list.result.tools.map((t) => t.name);
  assert.ok(names.includes('fake.ping'));
  assert.ok(names.includes('fake.echo'));
  assert.ok(names.includes('custom.one'));
  assert.ok(!names.includes('fake.execute_code'), 'danger adapter tool hidden when evalEnabled=false');
  assert.ok(!names.includes('editor.eval'), 'editor.eval hidden when evalEnabled=false');

  const ping = await rpcCall('fake.ping');
  assert.equal(ping.result?.content?.[0]?.text, 'pong', '/rpc routes adapter tool');
  const echo = await rpcCall('fake.echo', { text: '你好' });
  assert.equal(echo.result?.content?.[0]?.text, '你好');
});

test('toolProfiles：?profile= 与 x-mcp-profile 裁剪 /rpc 工具列表并门控调用', async () => {
  const post = async (urlPath, headers, body) => {
    const r = await fetch(baseUrl + urlPath, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return r.json();
  };
  const list = await post('/rpc?profile=slim', {}, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.deepEqual(list.result.tools.map((t) => t.name).sort(), ['bridge.list', 'server.status']);
  const denied = await post('/rpc', { 'x-mcp-profile': 'slim' }, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'fake.ping', arguments: {} } });
  assert.match(JSON.stringify(denied), /not allowed by tool profile 'slim'/);
  const allowed = await post('/rpc', { 'x-mcp-profile': 'slim' }, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'bridge.list', arguments: {} } });
  assert.match(allowed.result.content[0].text, /"bridges"/);
});

test('/rpc 与 MCP 使用同一分发器：list 一致、工具调用一致、evalEnabled 门控一致', async () => {
  const rpcNames = (await rpcList()).result.tools.map((t) => t.name).sort();

  const init = await mcpPost({
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'integration-test', version: '1.0.0' } },
  });
  assert.equal(init.status, 200);
  assert.ok(sessionId, 'streamable session initialized');
  await mcpPost({ jsonrpc: '2.0', method: 'notifications/initialized' });

  const mcpList = await mcpPost({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const mcpNames = mcpList.body.result.tools.map((t) => t.name).sort();
  assert.deepEqual(mcpNames, rpcNames, 'MCP and /rpc expose the same tool list');

  // 1) adapter 工具：两条路径都可达
  const mcpPing = await mcpPost({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'fake.ping', arguments: {} } });
  assert.equal(mcpPing.body.result.content[0].text, 'pong');

  // 2) bridge 自定义工具：两条路径都可达
  const rpcCustom = await rpcCall('custom.one', { a: 1 });
  assert.equal(rpcCustom.result.content[0].text, '{"method":"custom.one","params":{"a":1}}');
  const mcpCustom = await mcpPost({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'custom.one', arguments: { a: 2 } } });
  assert.equal(mcpCustom.body.result.content[0].text, '{"method":"custom.one","params":{"a":2}}');

  // 3) /rpc 直接调用 editor.eval 与 bridge.call('editor.eval') 都被 evalEnabled 拒绝
  const rpcEval = await rpcCall('editor.eval', { code: '1+1' });
  assert.match(rpcEval.error?.message || '', /editor\.eval is disabled \(evalEnabled=false\)/);
  assert.match(rpcEval.error?.data?.hint || '', /evalEnabled=true/);
  const rpcBridgeCall = await rpcCall('bridge.call', { target: 'test-bridge', method: 'editor.eval' });
  assert.match(rpcBridgeCall.error?.message || '', /editor\.eval is disabled \(evalEnabled=false\)/);

  // 4) MCP 路径也对 editor.eval / 危险 adapter 工具拒绝，并附带可操作 hint
  const mcpEval = await mcpPost({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'editor.eval', arguments: {} } });
  assert.equal(mcpEval.body.result.isError, true);
  const mcpEvalPayload = JSON.parse(mcpEval.body.result.content[0].text);
  assert.match(mcpEvalPayload.error, /editor\.eval is disabled/);
  assert.match(mcpEvalPayload.hint || '', /evalEnabled=true/);
  const rpcDanger = await rpcCall('fake.execute_code');
  assert.match(rpcDanger.error?.message || '', /code-execution tool is disabled \(evalEnabled=false\)/);
  const mcpDanger = await mcpPost({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'fake.execute_code', arguments: {} } });
  assert.equal(mcpDanger.body.result.isError, true);
  assert.match(mcpDanger.body.result.content[0].text, /code-execution tool is disabled/);
});

test('工具 annotations：内建工具/Unreal/Blender/adapter 透传，写操作有统一说明', async () => {
  const tools = (await rpcList()).result.tools;
  const byName = new Map(tools.map((t) => [t.name, t]));
  assert.equal(byName.get('server.status')?.annotations?.readOnlyHint, true);
  assert.equal(byName.get('bridge.list')?.annotations?.readOnlyHint, true);
  assert.equal(byName.get('bridge.call')?.annotations?.destructiveHint, true);
  assert.equal(byName.get('web.search')?.annotations?.openWorldHint, true);
  assert.equal(byName.get('fake.ping')?.annotations?.readOnlyHint, true, 'adapter annotations pass through');
  assert.equal(byName.get('unreal.health')?.annotations?.readOnlyHint, true);
  const createPrimitive = byName.get('unreal.model.create_primitive');
  assert.equal(createPrimitive?.annotations?.readOnlyHint, false);
  assert.equal(createPrimitive?.annotations?.destructiveHint, true);
  assert.match(createPrimitive?.description || '', /Write operation: preview with dryRun=true, then execute with confirm=true\./);
});

test('server.status 与 bridge.list 摘要/详情：结构化返回精简信息', async () => {
  const list = await rpcCall('bridge.list');
  const summary = JSON.parse(list.result.content[0].text);
  assert.equal(summary.count, 1);
  assert.equal(summary.bridges[0].toolCount, 2);
  assert.equal(summary.bridges[0].toolNames, undefined);
  assert.deepEqual(summary.conflicts, []);
  assert.equal(list.result.structuredContent?.count, 1, '/rpc also proxies structuredContent');

  const detailed = JSON.parse((await rpcCall('bridge.list', { detail: true })).result.content[0].text);
  assert.deepEqual(detailed.bridges[0].toolNames.sort(), ['custom.one', 'editor.eval']);

  const statusRes = await rpcCall('server.status');
  const status = JSON.parse(statusRes.result.content[0].text);
  assert.equal(status.status, 'ok');
  assert.equal(status.name, 'simple-mcp-server');
  assert.equal(status.version, require('../package.json').version);
  assert.equal(status.evalEnabled, false);
  assert.equal(status.bridgeCount, 1);
  assert.deepEqual(status.conflicts, []);
  assert.ok(status.adapters.some((a) => a.name === 'fake' && a.enabled));
  assert.equal(status.brain.loaded, false);
  assert.equal(statusRes.result.structuredContent?.version, status.version);

  const mcpStatus = await mcpPost({ jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: 'server.status', arguments: {} } });
  assert.equal(mcpStatus.body.result.structuredContent?.name, 'simple-mcp-server');
});

test('跨桥同名冲突：工具描述标注冲突，直接调用被拒并提示 bridge.call，显式指定桥可用', async () => {
  const second = await connectBridge('test-bridge-2', [
    { name: 'custom.one', description: 'duplicate fixture', inputSchema: { type: 'object' } },
  ]);
  await waitFor(async () => {
    const tools = (await rpcList()).result.tools;
    const t = tools.find((x) => x.name === 'custom.one');
    return /\[conflict: registered by 2 bridges/.test(t?.description || '');
  }, 10000, 'conflict annotation');

  const direct = await rpcCall('custom.one', { a: 1 });
  assert.match(direct.error?.message || '', /registered by multiple bridges/);
  assert.match(direct.error?.data?.hint || '', /bridge\.call/);
  const mcpDirect = await mcpPost({ jsonrpc: '2.0', id: 21, method: 'tools/call', params: { name: 'custom.one', arguments: {} } });
  assert.equal(mcpDirect.body.result.isError, true);
  assert.match(mcpDirect.body.result.content[0].text, /registered by multiple bridges/);

  const explicit = await rpcCall('bridge.call', { target: 'test-bridge', method: 'custom.one', params: { a: 7 } });
  assert.match(explicit.result.content[0].text, /custom\.one/);

  const status = JSON.parse((await rpcCall('server.status')).result.content[0].text);
  assert.equal(status.conflicts.length, 1);
  assert.equal(status.conflicts[0].tool, 'custom.one');
  assert.equal(status.conflicts[0].bridges.length, 2);

  second.close();
  await waitFor(async () => {
    const tools = (await rpcList()).result.tools;
    const t = tools.find((x) => x.name === 'custom.one');
    return !/\[conflict:/.test(t?.description || '');
  }, 10000, 'conflict cleared after closing second bridge');
});

test('MCP resources：工作流文档可见可读；/rpc 提供相同读取', async () => {
  const mcpList = await mcpPost({ jsonrpc: '2.0', id: 30, method: 'resources/list' });
  const resources = mcpList.body.result.resources;
  assert.ok(resources.some((r) => r.uri === 'simplemcp://docs/agent-workflows'));
  const mcpRead = await mcpPost({
    jsonrpc: '2.0', id: 31, method: 'resources/read', params: { uri: 'simplemcp://docs/agent-workflows' },
  });
  const text = mcpRead.body.result.contents[0].text;
  assert.match(text, /server\.status/);
  assert.match(text, /bridge\.call/);

  const rpcListRes = await rpc('resources/list', {});
  assert.ok(rpcListRes.result.resources.some((r) => r.uri === 'simplemcp://docs/agent-workflows'));
  const rpcRead = await rpc('resources/read', { uri: 'simplemcp://docs/agent-workflows' });
  assert.match(rpcRead.result.contents[0].text, /Blender/);
  const missing = await rpc('resources/read', { uri: 'simplemcp://docs/nope' });
  assert.match(missing.error?.message || '', /Unknown resource/);
});

test('server.reconnect / /reconnect：任何时间可重连；关闭 MCP 会话后客户端可重新连接，重复调用安全', async () => {
  // Ensure at least one MCP session exists from earlier tests.
  const before = await health();
  assert.ok(before.streamSessions >= 1, 'expected an active MCP session');
  const r = await fetch(baseUrl + '/reconnect', { method: 'POST' });
  const j = await r.json();
  assert.equal(j.status, 'ok');
  assert.equal(j.reconnecting, true);
  assert.ok(j.mcpSessionsClosed >= 1);
  await waitFor(async () => (await health()).streamSessions === 0, 5000, 'MCP sessions closed after reconnect');
  // Safe no-op when nothing is connected.
  const r2 = await fetch(baseUrl + '/reconnect', { method: 'POST' });
  const j2 = await r2.json();
  assert.equal(j2.status, 'ok');
  assert.equal(j2.mcpSessionsClosed, 0);
  // The MCP tool path works too (via /rpc here; no MCP session left to disturb).
  const call = await rpcCall('server.reconnect', {});
  assert.match(call.result?.content?.[0]?.text || '', /"reconnecting": true/);
});
