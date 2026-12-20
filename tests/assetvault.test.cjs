'use strict';
// AssetVault 内置模块回归：仅用临时合成夹具（零私有资产/索引入仓），验证动态扫描、
// 8 个工具路由、公开相对路径、GLB 审计与路径穿越拦截、未配置时隐藏/拒绝。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

let config, dispatch, toolsModule;

test.before(async () => {
  [config, dispatch, toolsModule] = await Promise.all([
    import('../dist/config.js'),
    import('../dist/toolDispatch.js'),
    import('../dist/tools.js'),
  ]);
});

function makeFixtureGlb() {
  const gltf = {
    asset: { version: '2.0' },
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 2, 3] }],
  };
  let json = Buffer.from(JSON.stringify(gltf), 'utf8');
  while (json.length % 4) json = Buffer.concat([json, Buffer.from(' ')]);
  const total = 12 + 8 + json.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const chunk = Buffer.alloc(8);
  chunk.writeUInt32LE(json.length, 0);
  chunk.writeUInt32LE(0x4e4f534a, 4);
  return Buffer.concat([header, chunk, json]);
}

async function makeFixtureVault() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'smcp-assetvault-'));
  await fsp.mkdir(path.join(dir, 'glb', 'demo-pack'), { recursive: true });
  await fsp.mkdir(path.join(dir, 'ui', 'hud', 'buttons'), { recursive: true });
  await fsp.writeFile(path.join(dir, 'catalog.json'), JSON.stringify({
    entries: [{
      id: 'prop_crate', name: 'Prop Crate', pack: 'demo-pack', kind: 'prop',
      outputPath: 'glb/demo-pack/crate.glb', dimensions: [1, 2, 3], triangleCount: 12, tags: ['crate', 'box'],
    }],
  }), 'utf8');
  await fsp.writeFile(path.join(dir, 'glb', 'demo-pack', 'crate.glb'), makeFixtureGlb());
  await fsp.writeFile(path.join(dir, 'ui', 'hud', 'manifest.json'), JSON.stringify({
    overviewBoard: 'ui/hud/board.png',
    items: [{
      id: 'btn_ok', name: 'OK Button', relPath: 'ui/hud/buttons/btn_ok.png',
      category: 'buttons', width: 64, height: 64, recommendedUse: 'confirm action',
    }],
  }), 'utf8');
  return dir;
}

test('AssetVault 内置模块：动态扫描、8 工具路由、GLB 审计与路径穿越拦截', async () => {
  const cfg = config.getCachedConfig();
  const oldRoots = cfg.assetRoots;
  const oldEnv = process.env.FT_SHARED_ASSETS_ROOT;
  const tmpDir = await makeFixtureVault();
  try {
    delete process.env.FT_SHARED_ASSETS_ROOT;
    cfg.assetRoots = tmpDir;
    const assetTools = toolsModule.getMergedTools().filter((t) => t.name.startsWith('assetvault.'));
    assert.equal(assetTools.length, 8);
    for (const name of ['stats', 'list_packs', 'search', 'get_bounds', 'list_ui_sprites', 'get_preview', 'audit_glb', 'reload_index']) {
      assert.ok(assetTools.some((t) => t.name === `assetvault.${name}`), `missing assetvault.${name}`);
    }
    const profileTools = toolsModule.getMergedTools('assetvault').map((t) => t.name);
    assert.ok(profileTools.includes('assetvault.stats'));

    const statsRes = await dispatch.dispatchTool('assetvault.stats', {}, null);
    assert.ok(!statsRes.text.includes(tmpDir), 'must not leak absolute root');
    const stats = JSON.parse(statsRes.text);
    assert.equal(stats.totalAssets, 1);
    assert.equal(stats.uiSpriteCount, 1);
    assert.equal(stats.vaultExists, true);

    const searchRes = await dispatch.dispatchTool('assetvault.search', { query: 'crate' }, null);
    const search = JSON.parse(searchRes.text);
    assert.equal(search.items[0].id, 'prop_crate');

    const boundsRes = await dispatch.dispatchTool('assetvault.get_bounds', { id: 'prop_crate' }, null);
    assert.equal(JSON.parse(boundsRes.text).found, true);

    const uiRes = await dispatch.dispatchTool('assetvault.list_ui_sprites', { group: 'buttons' }, null);
    assert.equal(JSON.parse(uiRes.text).items[0].id, 'btn_ok');

    const auditRes = await dispatch.dispatchTool('assetvault.audit_glb', { relativePath: 'glb/demo-pack/crate.glb' }, null);
    const audit = JSON.parse(auditRes.text);
    assert.equal(audit.pass, true);
    assert.equal(audit.tris, 1);
    assert.equal(audit.drawCalls, 1);

    const traversal = await dispatch.dispatchTool('assetvault.audit_glb', { relativePath: '../outside.glb' }, null);
    assert.equal(traversal.isError, true);
    assert.match(traversal.text, /ERR_PATH_TRAVERSAL/);

    const reload = await dispatch.dispatchTool('assetvault.reload_index', {}, null);
    assert.equal(JSON.parse(reload.text).reloaded, true);
  } finally {
    cfg.assetRoots = oldRoots;
    if (oldEnv === undefined) delete process.env.FT_SHARED_ASSETS_ROOT;
    else process.env.FT_SHARED_ASSETS_ROOT = oldEnv;
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

test('AssetVault 未配置 assetRoots/env 时隐藏工具并明确拒绝调用', async () => {
  const cfg = config.getCachedConfig();
  const oldRoots = cfg.assetRoots;
  const oldEnv = process.env.FT_SHARED_ASSETS_ROOT;
  try {
    cfg.assetRoots = '';
    delete process.env.FT_SHARED_ASSETS_ROOT;
    assert.ok(!toolsModule.getMergedTools().some((t) => t.name.startsWith('assetvault.')));
    await assert.rejects(
      () => dispatch.dispatchTool('assetvault.stats', {}, null),
      /AssetVault is not configured/,
    );
  } finally {
    cfg.assetRoots = oldRoots;
    if (oldEnv === undefined) delete process.env.FT_SHARED_ASSETS_ROOT;
    else process.env.FT_SHARED_ASSETS_ROOT = oldEnv;
  }
});
