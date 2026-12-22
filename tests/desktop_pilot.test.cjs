'use strict';
// Desktop Pilot 独立插件接入回归：默认关闭不加载；显式 enabled+path 时经 hub 暴露 desktop.* 工具，
// dry-run act 不执行输入。使用临时端口 hub，不触碰 45678 与真实鼠标键盘。
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const ROOT = path.resolve(__dirname, '..');
const PLUGIN_DIR = path.join(ROOT, 'components', 'SimpleMCPDesktopPilot');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}

test('Desktop Pilot 默认关闭：配置缺省时不加载、不出现 desktop.* 工具', async () => {
  const [config, tools] = await Promise.all([import('../dist/config.js'), import('../dist/tools.js')]);
  const cfg = config.getCachedConfig();
  const old = cfg.desktopPilot;
  try {
    cfg.desktopPilot = { enabled: false, path: PLUGIN_DIR };
    assert.ok(!tools.getMergedTools().some((t) => t.name.startsWith('desktop.')));
    assert.ok(!tools.getMergedTools('desktop').some((t) => t.name.startsWith('desktop.')));
    assert.deepEqual(config.BUILTIN_TOOL_PROFILES.desktop.includes('desktop.*'), true);
  } finally { cfg.desktopPilot = old; }
});

test('Desktop Pilot 独立插件：显式启用后 hub 暴露 7 个 desktop.* 工具且 dry-run 只返回计划', { skip: fs.existsSync(path.join(PLUGIN_DIR, 'dist', 'index.js')) ? false : 'SimpleMCPDesktopPilot not found' }, async () => {
  const port = await getFreePort();
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'smcp-desktop-'));
  const config = {
    ip: '127.0.0.1', port, encryption: false, encryptionKey: '', evalEnabled: false,
    allowedIps: ['127.0.0.1', '::1'], authToken: '', allowedTools: [], toolProfiles: {},
    exposeDisconnectedEngineTools: false, defaultToolProfile: '',
    desktopPilot: { enabled: true, path: PLUGIN_DIR, dataDir: path.join(tmpDir, 'pilot-data'), gatewayUrl: 'http://127.0.0.1:1', visionProfile: 'vision' },
    limits: { maxBodyBytes: 1048576, maxUploadBytes: 1048576, maxPromptChars: 32000, maxContextBytes: 262144, maxAiConcurrent: 4, maxToolArgsBytes: 262144 },
    llm: { enabled: false, provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o', temperature: 0.7, maxTokens: 1024 },
    mcpServers: [],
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
        if (h.status === 'ok') {
          const r = await (await fetch(base + '/rpc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })).json();
          if ((r.result?.tools || []).some((t) => t.name === 'desktop.status')) { ready = true; break; }
        }
      } catch { /* starting */ }
      await sleep(150);
    }
    assert.ok(ready, 'desktop plugin did not load\n' + logs.slice(-2500));
    const rpc = async (method, params) => (await fetch(base + '/rpc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json();
    const list = await rpc('tools/list', {});
    const desktop = (list.result.tools || []).map((t) => t.name).filter((n) => n.startsWith('desktop.'));
    assert.deepEqual(desktop.sort(), ['desktop.act', 'desktop.observe', 'desktop.set_mode', 'desktop.status', 'desktop.stop', 'desktop.task.run', 'desktop.task.status']);
    const status = await rpc('tools/call', { name: 'desktop.status', arguments: {} });
    const st = JSON.parse(status.result.content[0].text);
    assert.equal(st.mode, 'dry-run');
    const act = await rpc('tools/call', { name: 'desktop.act', arguments: { commands: [{ type: 'move', x: 1, y: 2 }] } });
    const actData = JSON.parse(act.result.content[0].text);
    assert.equal(actData.dryRun, true);
    assert.equal(actData.planned.length, 1);
    const noConfirm = await rpc('tools/call', { name: 'desktop.set_mode', arguments: { mode: 'drive' } });
    assert.match(JSON.stringify(noConfirm), /confirm:true/);
  } finally {
    try { child.kill(); } catch { /* ignore */ }
    await sleep(250);
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});
