import { readFileSync, existsSync, copyFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { log } from './logger.js';
// ── Config ──

const __dirname = dirname(fileURLToPath(import.meta.url));
// 允许用环境变量指向另一份配置文件（集成测试/多实例）；默认是仓库根目录 config.json。
const CONFIG_PATH = process.env.SIMPLE_MCP_CONFIG || join(__dirname, '..', 'config.json');
const CONFIG_TEMPLATE_PATH = join(__dirname, '..', 'config.json.template');

export interface LLMEndpointConfig {
  baseUrl: string;
  model: string;
  apiKey?: string;
  provider?: string;
  temperature?: number;
  maxTokens?: number;
}

export interface LLMConfig {
  enabled: boolean;
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
  maxTokens: number;
  /** 回退渠道(≤3,按序尝试;各带自己的 apiKey;ollama 可免 key) */
  fallbacks?: LLMEndpointConfig[];
}

/** One external MCP server this server connects to as an MCP *client* (plan C).
 *  Its tools are exposed under "<toolsPrefix>.<toolName>" (default prefix = name).
 *  Example (BlenderMCP): {"name":"blender","command":"uvx","args":["blender-mcp"]}
 *  env: merged over the server's own environment (e.g. {"BLENDER_PORT":"9877"} to
 *  point a second blender-mcp instance at a different Blender socket). */
export interface MCPServerConfig {
  name: string;
  /** stdio executable; use transport=http for URL-based MCP servers. */
  command?: string;
  args?: string[];
  /** External MCP transport. Defaults to stdio for backward compatibility. */
  transport?: 'stdio' | 'streamable-http';
  /** Streamable HTTP MCP endpoint when transport is streamable-http. */
  url?: string;
  headers?: Record<string, string>;
  env?: Record<string, string>;
  enabled?: boolean;
  toolsPrefix?: string;
}

/** Web search configuration (web.search tool). */
export interface WebSearchConfig {
  /** Provider priority order. Known names: "serper", "google", "bing", "ddg-html", "ddg-lite".
   *  Unknown names are skipped; providers without credentials are skipped too. */
  order: string[];
  /** Locale for CJK queries: "zh-CN" (serper gl/hl, google hl/gl, bing mkt, ddg kl). Non-CJK queries use the matching en-US locale. */
  region: string;
  /** Serper.dev Google Search API (free ~2500 queries/month, no credit card).
   *  Underlying index is Google — best quality for Chinese. Empty apiKey disables serper. */
  serper: { apiKey: string };
  /** Google Programmable Search Engine (JSON API) — *closed to new customers*
   *  (existing keys work until 2027-01-01). Empty apiKey/cx disables google. */
  google: { apiKey: string; cx: string };
  /** Per-provider fetch/parse timeout (ms). */
  providerTimeoutMs: number;
  /** After this many consecutive failures a provider is skipped for cooldownMs. */
  cooldownMs: number;
}

export interface AppConfig {
  ip: string;
  port: number;
  evalEnabled: boolean;
  encryption: boolean;
  encryptionKey: string;
  abCacheDir: string;
  /** IPs allowed to call the AI-facing HTTP endpoints (/rpc, /sse, /mcp). Default: loopback only. */
  allowedIps: string[];
  /** Optional bearer token. Empty/missing preserves legacy unauthenticated local mode. */
  authToken: string;
  /** Optional allowlist for exposed tool names (empty means all safe registered tools). */
  allowedTools: string[];
  /** Named tool subsets (pattern arrays like allowedTools). Select per request with ?profile= or x-mcp-profile. */
  toolProfiles: Record<string, string[]>;
  /** Keep curated Blender/Unreal tools listed even when their adapter is not connected. Default false (slimmer tool list). */
  exposeDisconnectedEngineTools: boolean;
  /** Optional profile name used when a request has no ?profile= / x-mcp-profile. Empty = full tool list. */
  defaultToolProfile: string;
  /** Local AssetVault root(s) for built-in assetvault.* tools; first non-empty entry wins. Falls back to FT_SHARED_ASSETS_ROOT. No private assets are stored in the repo. */
  assetRoots?: string | string[];
  /** Optional independent Desktop Pilot plugin (default off; enabled:true + path required). */
  desktopPilot?: { enabled?: boolean; path?: string; dataDir?: string; gatewayUrl?: string; visionProfile?: string; maxSteps?: number; maxTokens?: number };
  /** Resource limits for untrusted requests. */
  limits: { maxBodyBytes: number; maxUploadBytes: number; maxPromptChars: number; maxContextBytes: number; maxAiConcurrent: number; maxToolArgsBytes: number; maxToolResultChars?: number };
  llm: LLMConfig;
  /** External MCP servers (e.g. BlenderMCP) to proxy tools from. */
  mcpServers: MCPServerConfig[];
  webSearch: WebSearchConfig;
  /** ai-brain 进程内插件(SimpleAIBrain M01 §5);缺省不加载 */
  aiBrain?: { path?: string; passiveLog?: { enabled?: boolean; tools?: string[]; maxParamChars?: number }; consolidation?: { schedule?: string; maxSessionsPerRun?: number } };
}

let appConfigCache: AppConfig | null = null;

export function getCachedConfig(): AppConfig {
  if (!appConfigCache) appConfigCache = loadAppConfig();
  return appConfigCache;
}

/** Warm the config cache at startup and return the loaded config. */
export function reloadConfig(): AppConfig {
  appConfigCache = loadAppConfig();
  return appConfigCache;
}

const DEFAULT_ALLOWED_IPS = ['127.0.0.1', '::1'];

/** 工具白名单匹配：空数组不限制；支持精确名和前缀通配（如 "scene.*"、"blender.rig.*"、"*"）。 */
export function isToolAllowedByPolicy(toolName: string, allowedTools: string[]): boolean {
  if (!Array.isArray(allowedTools) || allowedTools.length === 0) return true;
  for (const raw of allowedTools) {
    if (typeof raw !== 'string') continue;
    const pattern = raw.trim();
    if (!pattern) continue;
    if (pattern === '*' || pattern === toolName) return true;
    if (pattern.endsWith('*') && toolName.startsWith(pattern.slice(0, -1))) return true;
  }
  return false;
}

/** Built-in tool profiles; config toolProfiles can override/extend them. */
export const BUILTIN_TOOL_PROFILES: Record<string, string[]> = {
  // Merged gateway: 5 tools expose every allowed tool via tools.catalog + tools.call.
  gateway: ['server.status', 'server.reconnect', 'bridge.list', 'bridge.call', 'tools.catalog', 'tools.call'],
  minimal: ['server.*', 'bridge.list', 'bridge.call'],
  // Escape hatch: list everything (subject to allowedTools/evalEnabled/connection visibility).
  full: ['*'],
  unity: [
    'server.*', 'bridge.*', 'game.*', 'input.*', 'ui.*', 'ngui.*', 'uitk.*',
    'scene.*', 'scene_view.*', 'camera.*', 'physics.*', 'editor.*', 'asset.*',
    'audio.*', 'nav.*', 'particle.*', 'playerprefs.*', 'castle.*',
    'tools.list_categories', 'tools.enable', 'tools.disable', 'tools.reset',
  ],
  blender: ['server.*', 'bridge.*', 'blender.*'],
  unreal: ['server.*', 'bridge.*', 'unreal.*'],
  houdini: ['server.*', 'bridge.*', 'houdini.*'],
  uiforge: ['server.*', 'bridge.*', 'uiforge.*'],
  gamefeelings: ['server.*', 'bridge.*', 'gamefeelings.*'],
  ftengine: ['server.*', 'bridge.*', 'ftengine.*'],
  assetvault: ['server.*', 'bridge.*', 'assetvault.*'],
  desktop: ['server.*', 'bridge.*', 'desktop.*'],
  memory: ['server.*', 'bridge.*', 'memory.*'],
};

function sanitizeToolProfiles(raw: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const blocked = new Set(['__proto__', 'constructor', 'prototype']);
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const name = key.trim();
    if (!name || name.length > 64 || blocked.has(name) || !Array.isArray(value)) continue;
    const patterns = value
      .filter((x): x is string => typeof x === 'string')
      .map((x) => x.trim())
      .filter((x) => x.length > 0 && x.length <= 200);
    if (patterns.length > 0) out[name] = patterns;
  }
  return out;
}

export function loadAppConfig(): AppConfig {
  const defaults: AppConfig = {
    ip: '127.0.0.1',
    port: 45678,
    evalEnabled: true,
    encryption: false,
    encryptionKey: '',
    allowedIps: [...DEFAULT_ALLOWED_IPS],
    authToken: '',
    allowedTools: [],
    toolProfiles: { ...BUILTIN_TOOL_PROFILES },
    exposeDisconnectedEngineTools: false,
    defaultToolProfile: '',
    assetRoots: '',
    desktopPilot: { enabled: false, path: '' },
    limits: { maxBodyBytes: 1024 * 1024, maxUploadBytes: 512 * 1024 * 1024, maxPromptChars: 32_000, maxContextBytes: 256 * 1024, maxAiConcurrent: 4, maxToolArgsBytes: 256 * 1024, maxToolResultChars: 0 },
    llm: {
      enabled: false,
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-4o',
      temperature: 0.7,
      maxTokens: 1024,
    },
    abCacheDir: join(process.cwd(), 'ab-cache'),
    mcpServers: [],
    webSearch: {
      order: ['serper', 'google', 'bing', 'ddg-html', 'ddg-lite'],
      region: 'zh-CN',
      serper: { apiKey: '' },
      google: { apiKey: '', cx: '' },
      providerTimeoutMs: 15_000,
      cooldownMs: 60_000,
    },
  };
  // ── Auto-create config.json from config.json.template when missing ──
  // Replaces the manual "rename .template" step. config.json is gitignored,
  // so this never touches tracked files.
  if (!existsSync(CONFIG_PATH) && existsSync(CONFIG_TEMPLATE_PATH)) {
    try {
      copyFileSync(CONFIG_TEMPLATE_PATH, CONFIG_PATH);
      log('[Server] config.json not found — copied from config.json.template');
    } catch (e: any) {
      log('[Server] Failed to copy config.json.template → config.json:', e.message);
    }
  }
  if (!existsSync(CONFIG_PATH)) return defaults;
  try {
    const raw = JSON.parse(readFileSync(CONFIG_PATH, 'utf-8'));
    const cfg: AppConfig = {
      ...defaults,
      ...raw,
      // Deep-merge llm (fallbacks 净化在下方;浅展开会丢缺省字段)
      llm: { ...defaults.llm, ...(raw.llm ?? {}) },
      // Deep-merge webSearch (shallow spread would drop sub-objects like google/serper)
      limits: { ...defaults.limits, ...(raw.limits ?? {}) },
      allowedTools: Array.isArray(raw.allowedTools)
        ? (raw.allowedTools as unknown[])
            .filter((x: unknown): x is string => typeof x === 'string')
            .map((x) => x.trim())
            .filter((x) => x.length > 0 && x.length <= 200)
        : [],
      toolProfiles: { ...BUILTIN_TOOL_PROFILES, ...sanitizeToolProfiles(raw.toolProfiles) },
      exposeDisconnectedEngineTools: raw.exposeDisconnectedEngineTools === true,
      defaultToolProfile: typeof raw.defaultToolProfile === 'string' ? raw.defaultToolProfile.trim().slice(0, 64) : '',
      assetRoots: Array.isArray(raw.assetRoots)
        ? (raw.assetRoots as unknown[]).filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim())
        : typeof raw.assetRoots === 'string'
          ? raw.assetRoots.trim()
          : '',
      authToken: typeof raw.authToken === 'string' ? raw.authToken : '',
      webSearch: {
        ...defaults.webSearch,
        ...(raw.webSearch ?? {}),
        google: { ...defaults.webSearch.google, ...((raw.webSearch ?? {}).google ?? {}) },
        serper: { ...defaults.webSearch.serper, ...((raw.webSearch ?? {}).serper ?? {}) },
      },
    };
    // Sanitize llm.fallbacks: ≤3,必须是带非空 baseUrl/model 的对象
    if (Array.isArray(cfg.llm.fallbacks)) {
      cfg.llm.fallbacks = cfg.llm.fallbacks
        .filter((fb: unknown) => !!fb && typeof fb === 'object')
        .map((fb: { baseUrl?: unknown; model?: unknown }) => fb as { baseUrl?: string; model?: string })
        .filter((fb) => typeof fb.baseUrl === 'string' && fb.baseUrl.length > 0 && typeof fb.model === 'string' && fb.model.length > 0)
        .slice(0, 3) as LLMConfig['fallbacks'];
    } else {
      delete cfg.llm.fallbacks;
    }
    // Missing/absent/empty allowedIps → loopback-only default
    if (!Array.isArray(cfg.allowedIps) || cfg.allowedIps.length === 0) {
      cfg.allowedIps = [...DEFAULT_ALLOWED_IPS];
    }
    // Sanitize provider order: drop empties, keep only known names (validated in websearch.ts)
    if (!Array.isArray(cfg.webSearch.order)) cfg.webSearch.order = [...defaults.webSearch.order];
    // maxToolResultChars: 0 表示不限制；仅接受非负数字
    const rawResultLimit = (raw.limits ?? {}) as { maxToolResultChars?: unknown };
    cfg.limits.maxToolResultChars =
      typeof rawResultLimit.maxToolResultChars === 'number' && rawResultLimit.maxToolResultChars > 0
        ? Math.floor(rawResultLimit.maxToolResultChars)
        : 0;
    return cfg;
  } catch (e: any) {
    log('[Server] Config parse error, using defaults:', e.message);
    return defaults;
  }
}

/** True if the given remote address may call AI-facing HTTP endpoints.
 *  Normalizes IPv4-mapped IPv6 (::ffff:127.0.0.1 → 127.0.0.1). */
export function isAuthorized(headers: { authorization?: string | string[] }): boolean {
  const token = getCachedConfig().authToken;
  if (!token) return true;
  const value = headers.authorization;
  const expected = `Bearer ${token}`;
  return typeof value === 'string' && value.length === expected.length && value === expected;
}

export function isIpAllowed(remoteAddress: string | undefined): boolean {
  if (!remoteAddress) return false;
  let ip = remoteAddress;
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  return getCachedConfig().allowedIps.includes(ip);
}