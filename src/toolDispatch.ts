// ── 统一工具分发层 ──
// MCP（/mcp-stream、/sse）与 /rpc 共用这一份分发逻辑，避免两条路径在
// 路由范围、evalEnabled、allowedTools 等门控上漂移。传输层只负责把
// ToolDispatchResult 包装成各自协议的响应，不再重复写工具分支。

import { getCachedConfig, isToolAllowedByPolicy } from './config.js';
import {
  bridges,
  toolToBridge,
  bridgesRegisteringTool,
  findBridgeToolConflicts,
  callBridge,
  callBridgeById,
} from './bridgeState.js';
import { getBrain, isBrainTool } from './pluginHost.js';
import { isAdapterTool, isDangerAdapterTool, callAdapterTool, getAdapterHealth } from './mcpAdapter.js';
import { isCuratedBlenderTool, runCuratedBlenderTool } from './blender/blenderTools.js';
import { isCuratedUnrealTool, runCuratedUnrealTool } from './unreal/unrealTools.js';
import { isUnrealAssetTool, runUnrealAssetTool } from './unreal/unrealAssetTools.js';
import { runUnrealCapabilityTool } from './unreal/unrealCapabilityTools.js';
import { runUnrealPipelineTool } from './unreal/unrealPipelineTools.js';
import { isUnrealFractureTool, runUnrealFractureTool } from './unreal/unrealFractureTools.js';
import { isUnrealModelTool, runUnrealModelTool } from './unreal/unrealModelTools.js';
import { searchWeb } from './websearch.js';
import { getMergedTools } from './tools.js';
import { requestMcpReconnect } from './mcpReconnect.js';
import { callAssetVaultTool, getAssetVaultStatus, isAssetVaultTool } from './assetvault/host.js';
import { getDesktopPilot, isDesktopTool } from './desktopPilotHost.js';
import { SERVER_NAME, getServerVersion } from './version.js';

/** 分发结果：text 为返回给客户端的文本；isError 表示工具级失败（非协议错误）。 */
export interface ToolDispatchResult {
  text: string;
  isError?: boolean;
}

/** allowedTools 为空表示不限制；非空则在列表与执行两侧同时生效，支持前缀通配（如 scene.*）。 */
export function isToolAllowed(toolName: string): boolean {
  return isToolAllowedByPolicy(toolName, getCachedConfig().allowedTools);
}

/** 给常见失败附加可操作的下一步提示。 */
export function errorHint(message: string): string | undefined {
  if (/registered by multiple bridges/i.test(message)) {
    return 'Use bridge.call with target=<bridgeId> and method=<toolName> to pick the bridge explicitly.';
  }
  if (/Bridge disconnected/i.test(message)) {
    return 'Unity Play/Edit mode transitions or a reconnect may briefly drop the bridge; poll server.status/health until bridgeConnected=true and retry.';
  }
  if (/No bridge connected/i.test(message)) {
    return 'Start Unity/Godot with the MCP bridge component, then check server.status or bridge.list.';
  }
  if (/No bridge registered for tool/i.test(message)) {
    return 'Call bridge.list or server.status to see which bridges and tools are connected.';
  }
  if (/evalEnabled=false/i.test(message)) {
    return 'If this operation is intended, set evalEnabled=true in config.json and restart the server.';
  }
  if (/not allowed/i.test(message)) {
    return 'Update allowedTools in config.json (exact names or prefix patterns such as scene.* / blender.rig.*).';
  }
  if (/confirm=true or dryRun=true/i.test(message)) {
    return 'Call with dryRun=true to preview, then repeat with confirm=true to execute.';
  }
  if (/no connected .*adapter|adapter down|tool '.*' unavailable|No adapter registered/i.test(message)) {
    return 'Check server.status adapters; start the engine app and its MCP bridge/add-on, then retry.';
  }
  return undefined;
}

/** 把 JSON 对象结果同时暴露为 MCP structuredContent；非对象 JSON/纯文本返回 undefined。 */
export function toStructuredContent(text: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    /* not JSON */
  }
  return undefined;
}

/** 按 limits.maxToolResultChars 截断超大文本结果（0 表示不限制）。 */
export function applyResultBudget(toolName: string, result: ToolDispatchResult): ToolDispatchResult {
  const limit = getCachedConfig().limits.maxToolResultChars ?? 0;
  if (!limit || limit <= 0 || result.text.length <= limit) return result;
  const total = result.text.length;
  const suffix = `\n...[${toolName} result truncated: ${total} chars > limits.maxToolResultChars (${limit}); narrow the query or raise the limit]`;
  const cut = Math.max(0, limit - suffix.length);
  return { ...result, text: result.text.slice(0, cut) + suffix };
}

/** Shared server-side web search (used by both the MCP SDK call path and /rpc). */
async function webSearchToolText(args: Record<string, unknown>): Promise<string> {
  const query = String(args.query ?? '').trim();
  if (!query) throw new Error('Missing required argument: query');
  const max = Math.min(Math.max(Number.parseInt(String(args.maxResults ?? '5'), 10) || 5, 1), 10);
  // Overall guard on top of the per-provider timeouts (provider chain, see config.webSearch).
  const results = await Promise.race([
    searchWeb(query, max),
    new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('web search timed out (25s)')), 25_000);
    }),
  ]);
  return JSON.stringify(results, null, 2);
}

function unrealFamilyTool(toolName: string): boolean {
  return (
    isCuratedUnrealTool(toolName) ||
    isUnrealAssetTool(toolName) ||
    isUnrealFractureTool(toolName) ||
    isUnrealModelTool(toolName) ||
    toolName.startsWith('unreal.level.') ||
    toolName.startsWith('unreal.actor.') ||
    toolName.startsWith('unreal.material.') ||
    toolName.startsWith('unreal.animation.') ||
    toolName.startsWith('unreal.pipeline.')
  );
}

async function runUnrealFamilyTool(toolName: string, args: Record<string, unknown>): Promise<string> {
  if (isCuratedUnrealTool(toolName)) return runCuratedUnrealTool(toolName, args);
  if (isUnrealAssetTool(toolName)) return runUnrealAssetTool(toolName, args);
  if (isUnrealFractureTool(toolName)) return runUnrealFractureTool(toolName, args);
  if (isUnrealModelTool(toolName)) return runUnrealModelTool(toolName, args);
  if (
    toolName.startsWith('unreal.level.') ||
    toolName.startsWith('unreal.actor.') ||
    toolName.startsWith('unreal.material.') ||
    toolName.startsWith('unreal.animation.')
  ) {
    return runUnrealCapabilityTool(toolName, args);
  }
  return runUnrealPipelineTool(toolName, args);
}

async function dispatchToolCore(
  toolName: string,
  args: Record<string, unknown>,
  identity: unknown,
  profileName?: string,
): Promise<ToolDispatchResult> {
  const cfg = getCachedConfig();

  if (profileName) {
    const profiles = cfg.toolProfiles ?? {};
    if (!Object.prototype.hasOwnProperty.call(profiles, profileName)) {
      throw new Error(`Unknown tool profile: ${profileName}`);
    }
    if (!isToolAllowedByPolicy(toolName, profiles[profileName])) {
      throw new Error(`Tool is not allowed by tool profile '${profileName}': ${toolName}`);
    }
  }

  if (!isToolAllowed(toolName)) {
    throw new Error(`Tool is not allowed (allowedTools): ${toolName}`);
  }

  // ── Gateway meta-tools: merge many tool schemas into tools.call + tools.catalog ──
  if (toolName === 'tools.call') {
    const nestedName = typeof args.name === 'string' ? args.name.trim() : '';
    if (!nestedName) throw new Error("tools.call requires a non-empty 'name'");
    if (nestedName === 'tools.call') throw new Error('tools.call cannot invoke itself');
    let nestedArgs: unknown = args.arguments;
    if (nestedArgs === undefined || nestedArgs === null) nestedArgs = {};
    if (typeof nestedArgs === 'string') {
      try { nestedArgs = JSON.parse(nestedArgs); } catch { throw new Error('tools.call arguments must be a JSON object'); }
    }
    if (typeof nestedArgs !== 'object' || nestedArgs === null || Array.isArray(nestedArgs)) {
      throw new Error('tools.call arguments must be an object');
    }
    // gateway = unrestricted gateway (still subject to allowedTools/evalEnabled);
    // other profiles keep their profile restriction for nested calls.
    const nestedProfile = profileName && profileName !== 'gateway' ? profileName : undefined;
    return await dispatchTool(nestedName, nestedArgs as Record<string, unknown>, identity, nestedProfile);
  }
  if (toolName === 'tools.catalog') {
    const tools = profileName && profileName !== 'gateway' ? getMergedTools(profileName) : getMergedTools();
    const prefix = typeof args.prefix === 'string' ? args.prefix.trim().toLowerCase() : '';
    const search = typeof args.search === 'string' ? args.search.trim().toLowerCase() : '';
    const detail = args.detail === true;
    const rawLimit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.floor(args.limit) : 50;
    const limit = Math.max(1, Math.min(200, rawLimit));
    let matched = tools;
    if (prefix) {
      const p = prefix.endsWith('.') ? prefix : prefix + '.';
      matched = matched.filter((t) => t.name.toLowerCase() === prefix || t.name.toLowerCase().startsWith(p));
    }
    if (search) {
      matched = matched.filter((t) => t.name.toLowerCase().includes(search) || (t.description || '').toLowerCase().includes(search));
    }
    const counts: Record<string, number> = {};
    for (const t of tools) {
      const family = t.name.split('.')[0] || 'other';
      counts[family] = (counts[family] || 0) + 1;
    }
    const page = matched.slice(0, limit).map((t) => {
      if (detail) return { name: t.name, description: t.description, annotations: t.annotations, inputSchema: t.inputSchema };
      const summary = (t.description || '').replace(/^(\[[^\]]*\]\s*)+/, '').replace(/\s+/g, ' ').trim();
      return { name: t.name, description: summary.length > 160 ? summary.slice(0, 157) + '...' : summary };
    });
    return {
      text: JSON.stringify({
        total: tools.length,
        matched: matched.length,
        families: counts,
        ...(prefix ? { prefix } : {}),
        ...(search ? { search } : {}),
        tools: page,
        ...(matched.length > page.length ? { limit, note: 'narrow with prefix/search or raise limit (max 200)' } : {}),
      }, null, 2),
    };
  }

  if (toolName === 'server.reconnect') {
    const bridges = args.bridges === true;
    const result = requestMcpReconnect(100, bridges);
    return {
      text: JSON.stringify({
        success: true,
        reconnecting: true,
        ...result,
        message: 'MCP sessions closing (if any); clients auto-reconnect and fetch fresh tools/list. Safe no-op when nothing is connected.',
      }, null, 2),
    };
  }

  // ── Server-side status/management tools ──
  if (toolName === 'server.status') {
    const brain = getBrain();
    const status = {
      status: 'ok',
      name: SERVER_NAME,
      version: getServerVersion(),
      uptimeSeconds: Math.round(process.uptime()),
      evalEnabled: cfg.evalEnabled,
      allowedTools: cfg.allowedTools,
      toolProfiles: Object.keys(cfg.toolProfiles ?? {}),
      defaultToolProfile: cfg.defaultToolProfile || '',
      toolCount: getMergedTools().length,
      bridgeCount: bridges.size,
      bridges: [...bridges.entries()].map(([id, info]) => ({
        id,
        clientIp: info.clientIp,
        clientPort: info.clientPort,
        toolCount: info.tools.length,
        connectedForMs: Date.now() - info.connectedAt,
      })),
      conflicts: findBridgeToolConflicts(),
      assetVault: getAssetVaultStatus(),
      adapters: getAdapterHealth(),
      brain: brain ? { loaded: true, name: brain.name, toolCount: brain.getTools().length } : { loaded: false },
    };
    return { text: JSON.stringify(status, null, 2) };
  }

  if (toolName === 'bridge.list') {
    const detail = args.detail === true;
    const bridgeList = [...bridges.entries()].map(([id, info]) => ({
      id,
      clientIp: info.clientIp,
      clientPort: info.clientPort,
      displayName: `${info.clientIp}:${info.clientPort} (${id.slice(0, 8)})`,
      toolCount: info.tools.length,
      connectedForMs: Date.now() - info.connectedAt,
      ...(detail ? { toolNames: info.tools.map((t) => t.name) } : {}),
    }));
    return { text: JSON.stringify({ count: bridgeList.length, bridges: bridgeList, conflicts: findBridgeToolConflicts() }, null, 2) };
  }

  // ── ai-brain plugin tools (memory.*) — first in the chain ──
  if (isBrainTool(toolName)) {
    const brain = getBrain();
    if (!brain) throw new Error('ai-brain plugin not loaded');
    const result = await brain.callTool(toolName, args, identity);
    return { text: JSON.stringify(result.content ?? {}), isError: !!result.isError };
  }

  if (toolName === 'bridge.call') {
    const target = String(args.target || '');
    const method = String(args.method || '');
    const params = (args.params || {}) as Record<string, unknown>;
    if (!target) throw new Error('Missing required argument: target (bridgeId)');
    if (!method) throw new Error('Missing required argument: method (tool name)');
    // evalEnabled applies on execution too — bridge.call must not bypass the gate
    if (method === 'editor.eval' && !cfg.evalEnabled) {
      throw new Error('editor.eval is disabled (evalEnabled=false)');
    }
    const result = await callBridgeById(target, method, params);
    return { text: typeof result === 'string' ? result : JSON.stringify(result) };
  }

  if (toolName === 'web.search') {
    return { text: await webSearchToolText(args) };
  }

  // ── Built-in AssetVault (local public framework; root from config assetRoots / env) ──
  if (isAssetVaultTool(toolName)) {
    return await callAssetVaultTool(toolName, args);
  }

  // ── Desktop Pilot plugin (desktop.*) — default off, only when explicitly enabled ──
  if (isDesktopTool(toolName)) {
    const plugin = getDesktopPilot();
    if (!plugin) throw new Error('Desktop Pilot plugin is not loaded (enable config.desktopPilot.enabled and set path, then restart hub)');
    const result = await plugin.callTool(toolName, args);
    return {
      text: typeof result?.content === 'string' ? result.content : JSON.stringify(result?.content ?? {}),
      ...(result?.isError ? { isError: true } : {}),
    };
  }

  // ── Curated Blender template tools (blender.rig.*, blender.anim.*, ...) ──
  if (isCuratedBlenderTool(toolName)) {
    return { text: await runCuratedBlenderTool(toolName, args) };
  }

  // ── Curated Unreal tools (contract layer over execute_python) ──
  if (unrealFamilyTool(toolName)) {
    return { text: await runUnrealFamilyTool(toolName, args) };
  }

  // ── Enforce evalEnabled on execution too (listing filter is not a gate) ──
  if (toolName === 'editor.eval' && !cfg.evalEnabled) {
    throw new Error('editor.eval is disabled (evalEnabled=false)');
  }

  // ── External MCP adapter tools (e.g. blender.*) — proxy to the adapter's server ──
  if (isAdapterTool(toolName)) {
    if (isDangerAdapterTool(toolName) && !cfg.evalEnabled) {
      throw new Error('code-execution tool is disabled (evalEnabled=false)');
    }
    return { text: await callAdapterTool(toolName, args) };
  }

  // ── Bridge-registered tools ──
  const owners = bridgesRegisteringTool(toolName);
  if (owners.length > 1) {
    throw new Error(
      `Tool '${toolName}' is registered by multiple bridges (${owners.join(', ')}) — ` +
        `use bridge.call with target=<bridgeId> and method='${toolName}' to choose one explicitly`,
    );
  }
  const bridgeId = owners[0] ?? toolToBridge.get(toolName);
  if (!bridgeId) {
    if (bridges.size === 0) throw new Error('No bridge connected');
    throw new Error(
      `No bridge registered for tool '${toolName}' (${bridges.size} bridge(s) connected - use bridge.list to see all)`,
    );
  }
  const result = await callBridge(toolName, args);
  return { text: typeof result === 'string' ? result : JSON.stringify(result) };
}

/** 执行一个工具调用。失败一律抛 Error；工具级 isError 用返回值标记。 */
export async function dispatchTool(
  toolName: string,
  args: Record<string, unknown>,
  identity: unknown,
  profileName?: string,
): Promise<ToolDispatchResult> {
  const out = await dispatchToolCore(toolName, args, identity, profileName);
  return applyResultBudget(toolName, out);
}
