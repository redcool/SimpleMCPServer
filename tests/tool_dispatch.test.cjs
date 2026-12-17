'use strict';
// 分发层单元回归：allowedTools 执行侧门控、editor.eval 门控不触达 bridge、版本单一来源。
const test = require('node:test');
const assert = require('node:assert/strict');
const pkg = require('../package.json');

let config, state, dispatch, version;

test.before(async () => {
  [config, state, dispatch, version] = await Promise.all([
    import('../dist/config.js'),
    import('../dist/bridgeState.js'),
    import('../dist/toolDispatch.js'),
    import('../dist/version.js'),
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
