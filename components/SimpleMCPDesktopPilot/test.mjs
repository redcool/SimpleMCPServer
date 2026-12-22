import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createDesktopPlugin } from './dist/index.js';

test('Desktop Pilot plugin: default dry-run, drive requires confirm, dry-run act does not execute input', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'desktop-pilot-'));
  const plugin = createDesktopPlugin();
  try {
    await plugin.init({ config: { maxSteps: 2 }, dataDir: tmp, gatewayUrl: 'http://127.0.0.1:1', visionProfile: 'vision', logger: () => {} });
    const tools = plugin.getTools().map((t) => t.name);
    assert.deepEqual(tools, ['desktop.status', 'desktop.observe', 'desktop.set_mode', 'desktop.act', 'desktop.task.run', 'desktop.task.status', 'desktop.stop']);
    const status = await plugin.callTool('desktop.status', {});
    assert.equal(status.content.mode, 'dry-run');
    const dry = await plugin.callTool('desktop.act', { commands: [{ type: 'move', x: 1, y: 2 }, { type: 'type', text: 'hi' }] });
    assert.equal(dry.content.dryRun, true);
    assert.equal(dry.content.planned.length, 2);
    const noConfirm = await plugin.callTool('desktop.set_mode', { mode: 'drive' });
    assert.equal(noConfirm.isError, true);
    const drive = await plugin.callTool('desktop.set_mode', { mode: 'drive', confirm: true, leaseSeconds: 5 });
    assert.equal(drive.content.mode, 'drive');
    assert.equal(drive.content.leaseSeconds, 5);
    const st2 = await plugin.callTool('desktop.status', {});
    assert.equal(st2.content.guardActive, true);
    const mode = await plugin.callTool('desktop.set_mode', { mode: 'guide' });
    assert.equal(mode.content.mode, 'guide');
    const bad = await plugin.callTool('desktop.act', { commands: [{ type: 'rm -rf' }] });
    assert.equal(bad.isError, true);
    const stop = await plugin.callTool('desktop.stop', {});
    assert.equal(stop.content.stopped, true);
  } finally {
    await plugin.shutdown();
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
