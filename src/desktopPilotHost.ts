// Desktop Pilot plugin host: independent, default off, loaded only when
// config.desktopPilot.enabled === true and config.desktopPilot.path is set.
// Mirrors the ai-brain plugin model: failures degrade gracefully (hub continues).
import { existsSync } from 'fs';
import { dirname, isAbsolute, join, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { log } from './logger.js';
import { getCachedConfig } from './config.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export interface DesktopPluginLike {
  contractVersion: number;
  name: string;
  init(ctx: Record<string, unknown>): Promise<void>;
  getTools(): Array<{ name: string; description: string; inputSchema: Record<string, unknown>; annotations?: Record<string, unknown> }>;
  callTool(name: string, args: Record<string, unknown>): Promise<{ content: unknown; isError?: boolean }>;
  shutdown(): Promise<void>;
}

let plugin: DesktopPluginLike | null = null;

export function getDesktopPilot(): DesktopPluginLike | null { return plugin; }
export function isDesktopTool(name: string): boolean { return name.startsWith('desktop.'); }

function resolvePluginPath(p: string): string {
  return isAbsolute(p) ? p : resolve(REPO_ROOT, p);
}

export async function initDesktopPilot(serverVersion: string): Promise<void> {
  const cfg = getCachedConfig() as unknown as Record<string, unknown>;
  const dp = cfg.desktopPilot as Record<string, unknown> | undefined;
  // Default off: require explicit enabled:true AND a path.
  if (!dp || dp.enabled !== true || typeof dp.path !== 'string' || !dp.path.trim()) {
    log('[DesktopPilot] not enabled (default off) — plugin not loaded');
    return;
  }
  try {
    const root = resolvePluginPath(dp.path.trim());
    const entry = join(root, 'dist', 'index.js');
    if (!existsSync(entry)) {
      log('[DesktopPilot] WARNING: ' + entry + ' not found — hub continues without it');
      return;
    }
    const mod = (await import(pathToFileURL(entry).href)) as Record<string, unknown>;
    if (typeof mod.createDesktopPlugin !== 'function') throw new Error('dist/index.js does not export createDesktopPlugin()');
    const p = (mod.createDesktopPlugin as () => DesktopPluginLike)();
    if (!p || p.contractVersion !== 1) {
      log('[DesktopPilot] WARNING: contractVersion=' + String(p?.contractVersion) + ', expected 1 — plugin not loaded');
      return;
    }
    const dataDir = typeof dp.dataDir === 'string' && dp.dataDir ? resolvePluginPath(dp.dataDir) : join(root, 'data');
    await p.init({
      config: dp,
      dataDir,
      gatewayUrl: typeof dp.gatewayUrl === 'string' && dp.gatewayUrl ? dp.gatewayUrl : 'http://127.0.0.1:11435',
      visionProfile: typeof dp.visionProfile === 'string' && dp.visionProfile ? dp.visionProfile : 'vision',
      logger: (msg: string) => log('[DesktopPilot] ' + msg),
      serverVersion,
    });
    plugin = p;
    log(`[DesktopPilot] loaded '${p.name}' — tools: ${p.getTools().map((t) => t.name).join(', ')}`);
  } catch (e: any) {
    log('[DesktopPilot] WARNING: plugin load failed:', e?.message ?? String(e));
    plugin = null;
  }
}

export async function shutdownDesktopPilot(): Promise<void> {
  const p = plugin;
  plugin = null;
  if (!p) return;
  try { await p.shutdown(); } catch (e: any) {
    log('[DesktopPilot] shutdown error:', e?.message ?? String(e));
  }
}
