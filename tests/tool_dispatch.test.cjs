'use strict';
// 分发层单元回归：allowedTools 执行侧门控、editor.eval 门控不触达 bridge、版本单一来源。
const test = require('node:test');
const assert = require('node:assert/strict');
const pkg = require('../package.json');

let config, state, dispatch, version, blenderTools, toolsModule;

test.before(async () => {
  [config, state, dispatch, version, blenderTools, toolsModule] = await Promise.all([
    import('../dist/config.js'),
    import('../dist/bridgeState.js'),
    import('../dist/toolDispatch.js'),
    import('../dist/version.js'),
    import('../dist/blender/blenderTools.js'),
    import('../dist/tools.js'),
  ]);
});

test.after(() => {
  state.bridges.clear();
  state.toolToBridge.clear();
});

test('allowedTools 空表示不限；非空时在列表与执行两侧同时生效', async () => {
  const cfg = config.getCachedConfig();
  const old = cfg.allowedTools;
  try {
    cfg.allowedTools = [];
    assert.equal(dispatch.isToolAllowed('custom.one'), true);
    cfg.allowedTools = ['bridge.list'];
    assert.equal(dispatch.isToolAllowed('bridge.list'), true);
    assert.equal(dispatch.isToolAllowed('custom.one'), false);
    await assert.rejects(
      () => dispatch.dispatchTool('custom.one', {}, null),
      /Tool is not allowed \(allowedTools\): custom\.one/,
    );
  } finally {
    cfg.allowedTools = old;
  }
});

test('toolProfiles 裁剪工具列表并拒绝未授权调用；未知 profile 为空/报错', async () => {
  const cfg = config.getCachedConfig();
  const old = cfg.toolProfiles;
  try {
    cfg.toolProfiles = { ...config.BUILTIN_TOOL_PROFILES, slim: ['bridge.list', 'server.status'] };
    assert.deepEqual(toolsModule.getMergedTools('slim').map((t) => t.name).sort(), ['bridge.list', 'server.status']);
    assert.deepEqual(toolsModule.getMergedTools('nope'), []);
    const minimal = toolsModule.getMergedTools('minimal').map((t) => t.name);
    assert.ok(minimal.includes('server.status'));
    assert.ok(minimal.includes('bridge.list'));
    assert.ok(!minimal.includes('web.search'));
    const ok = await dispatch.dispatchTool('bridge.list', {}, null, 'slim');
    assert.match(ok.text, /"bridges"/);
    await assert.rejects(
      () => dispatch.dispatchTool('web.search', { query: 'x' }, null, 'slim'),
      /Tool is not allowed by tool profile 'slim': web\.search/,
    );
    await assert.rejects(
      () => dispatch.dispatchTool('bridge.list', {}, null, 'nope'),
      /Unknown tool profile: nope/,
    );
  } finally {
    cfg.toolProfiles = old;
  }
});

test('gateway profile 合并工具：5 个工具经 tools.call/tools.catalog 访问全部工具且不绕过门控', async () => {
  const cfg = config.getCachedConfig();
  const oldProfiles = cfg.toolProfiles;
  try {
    cfg.toolProfiles = { ...config.BUILTIN_TOOL_PROFILES };
    const minimal = toolsModule.getMergedTools('gateway').map((t) => t.name).sort();
    assert.deepEqual(minimal, ['bridge.call', 'bridge.list', 'server.reconnect', 'server.status', 'tools.call', 'tools.catalog']);
    const catalog = await dispatch.dispatchTool('tools.catalog', { prefix: 'server' }, null, 'gateway');
    assert.match(catalog.text, /server\.status/);
    const ok = await dispatch.dispatchTool('tools.call', { name: 'server.status', arguments: {} }, null, 'gateway');
    assert.match(ok.text, /"status"/);
    const reconnect = await dispatch.dispatchTool('server.reconnect', {}, null, 'gateway');
    assert.match(reconnect.text, /"reconnecting": true/);
    await assert.rejects(
      () => dispatch.dispatchTool('tools.call', { name: 'tools.call', arguments: { name: 'server.status' } }, null, 'gateway'),
      /cannot invoke itself/,
    );
    const full = toolsModule.getMergedTools('full').map((t) => t.name);
    assert.ok(full.includes('server.status') && full.includes('bridge.list'));
    // A non-gateway profile restricts nested calls too (no profile bypass).
    cfg.toolProfiles = { p: ['server.status', 'tools.call'] };
    await assert.rejects(
      () => dispatch.dispatchTool('tools.call', { name: 'bridge.list', arguments: {} }, null, 'p'),
      /Tool is not allowed by tool profile 'p': bridge\.list/,
    );
  } finally {
    cfg.toolProfiles = oldProfiles;
  }
});

test('未连接引擎的专属工具默认从列表隐藏（省上下文），开启 exposeDisconnectedEngineTools 可恢复', async () => {
  const cfg = config.getCachedConfig();
  const oldShow = cfg.exposeDisconnectedEngineTools;
  try {
    cfg.exposeDisconnectedEngineTools = false;
    const names = toolsModule.getMergedTools().map((t) => t.name);
    assert.ok(names.includes('unreal.health'), 'diagnostic Unreal tool stays visible');
    assert.ok(!names.includes('unreal.model.create_primitive'), 'operational Unreal tool hidden without adapter');
    assert.ok(!names.includes('blender.rig.validate'), 'curated Blender tools hidden without adapter');
    cfg.exposeDisconnectedEngineTools = true;
    const restored = toolsModule.getMergedTools().map((t) => t.name);
    assert.ok(restored.includes('unreal.model.create_primitive'));
    assert.ok(restored.includes('blender.rig.validate'));
  } finally {
    cfg.exposeDisconnectedEngineTools = oldShow;
  }
});

test('evalEnabled=false 时 dispatchTool 拒绝 editor.eval，且不会向 bridge 发送请求', async () => {
  const cfg = config.getCachedConfig();
  const oldEval = cfg.evalEnabled;
  let sent = false;
  cfg.evalEnabled = false;
  state.bridges.set('b1', {
    ws: { readyState: 1, send() { sent = true; } },
    id: 'b1',
    tools: [{ name: 'editor.eval', description: 'x', inputSchema: { type: 'object' } }],
    connectedAt: Date.now(),
    clientIp: '127.0.0.1',
    clientPort: 1,
  });
  state.toolToBridge.set('editor.eval', 'b1');
  try {
    await assert.rejects(
      () => dispatch.dispatchTool('editor.eval', {}, null),
      /editor\.eval is disabled \(evalEnabled=false\)/,
    );
    assert.equal(sent, false, 'bridge must not receive editor.eval');
  } finally {
    cfg.evalEnabled = oldEval;
    state.bridges.delete('b1');
    state.toolToBridge.delete('editor.eval');
  }
});

test('版本单一来源：getServerVersion() 来自 package.json', () => {
  assert.equal(version.getServerVersion(), pkg.version);
  assert.equal(version.SERVER_NAME, 'simple-mcp-server');
});

test('allowedTools 支持前缀通配（scene.* / blender.rig.*）与全量通配 *', () => {
  const cfg = config.getCachedConfig();
  const old = cfg.allowedTools;
  try {
    cfg.allowedTools = ['scene.*', 'blender.rig.*'];
    assert.equal(dispatch.isToolAllowed('scene.get_hierarchy'), true);
    assert.equal(dispatch.isToolAllowed('scene'), false);
    assert.equal(dispatch.isToolAllowed('blender.rig.humanoid'), true);
    assert.equal(dispatch.isToolAllowed('blender.mesh.primitive'), false);
    cfg.allowedTools = ['*'];
    assert.equal(dispatch.isToolAllowed('anything.here'), true);
    cfg.allowedTools = [];
    assert.equal(dispatch.isToolAllowed('anything.here'), true);
  } finally {
    cfg.allowedTools = old;
  }
});

test('applyResultBudget 按 limits.maxToolResultChars 截断并给出提示', () => {
  const cfg = config.getCachedConfig();
  const old = cfg.limits.maxToolResultChars;
  try {
    cfg.limits.maxToolResultChars = 200;
    const out = dispatch.applyResultBudget('fake.long', { text: 'a'.repeat(500) });
    assert.equal(out.text.length, 200);
    assert.match(out.text, /fake\.long result truncated: 500 chars > limits\.maxToolResultChars \(200\)/);

    cfg.limits.maxToolResultChars = 0;
    assert.equal(dispatch.applyResultBudget('fake.long', { text: 'a'.repeat(500) }).text.length, 500);
  } finally {
    cfg.limits.maxToolResultChars = old;
  }
});

test('toStructuredContent：对象 JSON 转结构化，数组和纯文本返回 undefined', () => {
  assert.deepEqual(dispatch.toStructuredContent('{"a":1}'), { a: 1 });
  assert.equal(dispatch.toStructuredContent('[1,2]'), undefined);
  assert.equal(dispatch.toStructuredContent('plain text'), undefined);
});

test('Blender curated 工具 annotations：只读工具标 readOnlyHint=true，写工具 false', () => {
  const tools = blenderTools.getCuratedBlenderTools();
  const byName = new Map(tools.map((t) => [t.name, t]));
  assert.equal(byName.get('blender.health')?.annotations?.readOnlyHint, true);
  assert.equal(byName.get('blender.mesh.primitive')?.annotations?.readOnlyHint, false);
  assert.equal(byName.get('blender.rig.validate')?.annotations?.readOnlyHint, true);
});

test('errorHint 覆盖常见失败并返回下一步提示', () => {
  assert.match(dispatch.errorHint('No bridge connected') || '', /bridge/);
  assert.match(dispatch.errorHint('editor.eval is disabled (evalEnabled=false)') || '', /evalEnabled=true/);
  assert.match(dispatch.errorHint('Tool is not allowed (allowedTools): x') || '', /allowedTools/);
  assert.match(dispatch.errorHint('Tool x is registered by multiple bridges (a, b)') || '', /bridge\.call/);
  assert.match(dispatch.errorHint('write operation requires confirm=true or dryRun=true') || '', /dryRun=true/);
  assert.match(dispatch.errorHint('Bridge disconnected: Bridge disconnected') || '', /retry/);
  assert.equal(dispatch.errorHint('something else'), undefined);
});
