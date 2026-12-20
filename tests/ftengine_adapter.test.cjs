'use strict';
// FTEngine MCP 适配器健康检查 + 集成回归（临时端口 hub，不触碰 45678）。
// CLI 路径优先取 FTENGINE_MCP_CLI，其次读取本机 config.json 的 ftengine 条目；都没有则跳过。
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const ROOT = path.resolve(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

function findFtEngineEntry() {
  const cliEnv = process.env.FTENGINE_MCP_CLI;
  if (cliEnv && fs.existsSync(cliEnv)) {
    return { name: 'ftengine', command: process.execPath, args: [cliEnv], toolsPrefix: 'ftengine', enabled: true };
  }
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
    const entry = (cfg.mcpServers || []).find((s) => s && s.name === 'ftengine');
    if (entry && entry.command) {
      const args = Array.isArray(entry.args) ? entry.args.slice() : [];
      const cli = args.find((a) => typeof a === 'string' && a.toLowerCase().endsWith('.mjs'));
      if (!cli || !fs.existsSync(cli)) return null;
      return entry;
    }
  } catch { /* no local config */ }
  return null;
}

const ftEntry = findFtEngineEntry();

test('FTEngine MCP adapter：hub 经 stdio 代理 15 工具，ftengine.health 离线也诚实返回', { skip: ftEntry ? false : 'FTEngine MCP CLI not available (set FTENGINE_MCP_CLI or local config ftengine)' }, async () => {
  const port = await getFreePort();
  const bridgePort = await getFreePort();
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'smcp-ftengine-'));
  // 将本地配置里的 --port 替换为临时空闲端口，避免与在线 45678/45710 冲突
  let args = Array.isArray(ftEntry.args) ? ftEntry.args.slice() : [];
  const pi = args.indexOf('--port');
  if (pi >= 0 && args[pi + 1] !== undefined) args[pi + 1] = String(bridgePort);
  else args = [...args, '--port', String(bridgePort), '--strip-prefix'];
  const env = { ...(ftEntry.env || {}), FTENGINE_MCP_BRIDGE_PORT: String(bridgePort), FTENGINE_MCP_SCREENSHOT_DIR: path.join(tmpDir, 'shots') };
  const config = {
    ip: '127.0.0.1', port, encryption: false, encryptionKey: '', evalEnabled: false,
    allowedIps: ['127.0.0.1', '::1'], authToken: '', allowedTools: [], toolProfiles: {},
    exposeDisconnectedEngineTools: true, defaultToolProfile: '',
    limits: { maxBodyBytes: 1048576, maxUploadBytes: 1048576, maxPromptChars: 32000, maxContextBytes: 262144, maxAiConcurrent: 4, maxToolArgsBytes: 262144 },
    llm: { enabled: false, provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o', temperature: 0.7, maxTokens: 1024 },
    mcpServers: [{ ...ftEntry, name: 'ftengine', command: ftEntry.command, args, env, toolsPrefix: 'ftengine', enabled: true }],
    webSearch: { order: [], region: 'zh-CN', serper: { apiKey: '' }, google: { apiKey: '', cx: '' }, providerTimeoutMs: 1000, cooldownMs: 1000 },
    abCacheDir: path.join(tmpDir, 'ab-cache'),
  };
  const configPath = path.join(tmpDir, 'config.json');
  await fsp.writeFile(configPath, JSON.stringify(config, null, 2), 'utf8');
  let logs = '';
  const child = spawn(process.execPath, [path.join(ROOT, 'dist', 'index.js')], {
    cwd: ROOT, env: { ...process.env, SIMPLE_MCP_CONFIG: configPath }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => { logs += String(d); });
  child.stderr.on('data', (d) => { logs += String(d); });
  try {
    const base = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 30000;
    let ready = false;
    while (Date.now() < deadline) {
      try {
        const h = await (await fetch(base + '/health')).json();
        if (h.status === 'ok' && Array.isArray(h.adapters) && h.adapters.some((a) => a.name === 'ftengine' && a.enabled)) { ready = true; break; }
      } catch { /* starting */ }
      await sleep(150);
    }
    assert.ok(ready, 'ftengine adapter did not become ready\n' + logs.slice(-3000));

    const rpc = async (method, params) => (await fetch(base + '/rpc', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })).json();
    const list = await rpc('tools/list', {});
    const names = (list.result?.tools || []).map((t) => t.name);
    const ftTools = names.filter((n) => n.startsWith('ftengine.'));
    assert.equal(ftTools.length, 15, 'expected 15 ftengine tools: ' + ftTools.join(', '));
    assert.ok(ftTools.includes('ftengine.health'));
    assert.ok(ftTools.includes('ftengine.scene.tree'));
    assert.ok(ftTools.includes('ftengine.screenshot.capture'));

    const health = await rpc('tools/call', { name: 'ftengine.health', arguments: {} });
    assert.ok(!health.error, JSON.stringify(health.error || {}));
    const text = health.result?.content?.[0]?.text || '';
    const data = JSON.parse(text);
    assert.equal(data.ok, true);
    assert.equal(data.server, 'ftengine-mcp');
    assert.equal(typeof data.engineVersion, 'string');
    assert.equal(typeof data.connected, 'boolean');
    assert.match(String(data.bridgeUrl), new RegExp('127\\.0\\.0\\.1:' + bridgePort));
  } finally {
    try { child.kill(); } catch { /* ignore */ }
    await sleep(250);
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});
