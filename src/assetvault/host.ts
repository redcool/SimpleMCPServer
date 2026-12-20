// AssetVault built-in host: public framework only (no private assets or prebuilt index).
// Asset root comes from config.assetRoots (first non-empty entry) or FT_SHARED_ASSETS_ROOT.
// Index is scanned dynamically; nothing about the local root is persisted in the repo.
import { getCachedConfig } from '../config.js';
import { log } from '../logger.js';
import type { ToolAnnotations } from '../types.js';
import { ASSET_VAULT_TOOLS, createAssetVaultMcpServer } from './AssetVaultMcpServer.js';

export interface AssetVaultTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: ToolAnnotations;
}

interface VaultServer {
  ensureIndex(): Promise<{ assets: unknown[]; uiSprites: unknown[]; warnings: unknown[] }>;
  callTool(name: string, args?: Record<string, unknown>): Promise<any>;
}

type VaultServerFactory = (options?: { vaultRoot?: string }) => VaultServer;

let server: VaultServer | null = null;
let serverRoot: string | null = null;

/** Resolve active local asset root: config.assetRoots (first non-empty) > FT_SHARED_ASSETS_ROOT. */
export function resolveAssetVaultRoot(): string | undefined {
  const cfg = getCachedConfig();
  const raw = (cfg as { assetRoots?: unknown }).assetRoots;
  if (Array.isArray(raw)) {
    const first = raw.find((x): x is string => typeof x === 'string' && x.trim().length > 0);
    if (first) return first.trim();
  } else if (typeof raw === 'string' && raw.trim()) {
    return raw.trim();
  }
  const envRoot = process.env.FT_SHARED_ASSETS_ROOT;
  if (typeof envRoot === 'string' && envRoot.trim()) return envRoot.trim();
  return undefined;
}

/** True when the local user configured an AssetVault root (config assetRoots or env). */
export function isAssetVaultConfigured(): boolean {
  return !!resolveAssetVaultRoot();
}

function getVaultServer(): VaultServer | null {
  const root = resolveAssetVaultRoot();
  if (!root) return null;
  if (!server || serverRoot !== root) {
    server = (createAssetVaultMcpServer as unknown as VaultServerFactory)({ vaultRoot: root });
    serverRoot = root;
  }
  return server;
}

export function getAssetVaultTools(): AssetVaultTool[] {
  if (!getVaultServer()) return [];
  const tools = ASSET_VAULT_TOOLS as unknown as Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>;
  return tools.map((t) => ({
    name: String(t.name),
    description: String(t.description ?? ''),
    inputSchema: (t.inputSchema ?? { type: 'object' }) as Record<string, unknown>,
    ...(t.name === 'assetvault.reload_index' ? {} : { annotations: { readOnlyHint: true, idempotentHint: true } }),
  }));
}

export function isAssetVaultTool(toolName: string): boolean {
  return toolName.startsWith('assetvault.');
}

/** Start the dynamic scan at hub startup (non-blocking; failures are logged, not fatal). */
export async function warmAssetVaultIndex(): Promise<void> {
  const srv = getVaultServer();
  if (!srv) return;
  try {
    const index = await srv.ensureIndex();
    log(`[AssetVault] index ready: ${index.assets.length} assets, ${index.uiSprites.length} UI sprites, ${index.warnings.length} warnings`);
  } catch (err: any) {
    log('[AssetVault] index scan failed:', err?.message ?? String(err));
  }
}

/** Execute one assetvault.* tool against the built-in vault server. */
export async function callAssetVaultTool(
  toolName: string,
  args: Record<string, unknown>,
): Promise<{ text: string; isError?: boolean }> {
  const srv = getVaultServer();
  if (!srv) {
    throw new Error('AssetVault is not configured: set assetRoots in config.json or FT_SHARED_ASSETS_ROOT');
  }
  const res = await srv.callTool(toolName, args);
  const content = Array.isArray(res?.content) ? res.content : [];
  const text = content
    .filter((c: any) => c && c.type === 'text' && typeof c.text === 'string')
    .map((c: any) => c.text)
    .join('\n');
  return {
    text: text || JSON.stringify(res),
    ...(res?.isError ? { isError: true } : {}),
  };
}

export function getAssetVaultStatus(): { configured: boolean; loaded: boolean } {
  const root = resolveAssetVaultRoot();
  return { configured: !!root, loaded: !!server && !!root };
}
