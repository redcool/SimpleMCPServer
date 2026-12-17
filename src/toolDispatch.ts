// ── 统一工具分发层 ──
// MCP（/mcp-stream、/sse）与 /rpc 共用这一份分发逻辑，避免两条路径在
// 路由范围、evalEnabled、allowedTools 等门控上漂移。传输层只负责把
// ToolDispatchResult 包装成各自协议的响应，不再重复写工具分支。

import { getCachedConfig } from './config.js';
import { bridges, toolToBridge, callBridge, callBridgeById } from './bridgeState.js';
import { getBrain, isBrainTool } from './pluginHost.js';
import { isAdapterTool, isDangerAdapterTool, callAdapterTool } from './mcpAdapter.js';
import { isCuratedBlenderTool, runCuratedBlenderTool } from './blender/blenderTools.js';
import { isCuratedUnrealTool, runCuratedUnrealTool } from './unreal/unrealTools.js';
import { isUnrealAssetTool, runUnrealAssetTool } from './unreal/unrealAssetTools.js';
import { runUnrealCapabilityTool } from './unreal/unrealCapabilityTools.js';
import { runUnrealPipelineTool } from './unreal/unrealPipelineTools.js';
import { isUnrealFractureTool, runUnrealFractureTool } from './unreal/unrealFractureTools.js';
import { isUnrealModelTool, runUnrealModelTool } from './unreal/unrealModelTools.js';
import { searchWeb } from './websearch.js';

/** 分发结果：text 为返回给客户端的文本；isError 表示工具级失败（非协议错误）。 */
export interface ToolDispatchResult {
  text: string;
  isError?: boolean;
}

/** allowedTools 为空表示不限制；非空则在列表与执行两侧同时生效。 */
export function isToolAllowed(toolName: string): boolean {
  const allowed = getCachedConfig().allowedTools;
  return allowed.length === 0 || allowed.includes(toolName);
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

/** 执行一个工具调用。失败一律抛 Error；工具级 isError 用返回值标记。 */
export async function dispatchTool(
  toolName: string,
  args: Record<string, unknown>,
  identity: unknown,
): Promise<ToolDispatchResult> {
  const cfg = getCachedConfig();

  if (!isToolAllowed(toolName)) {
    throw new Error(`Tool is not allowed (allowedTools): ${toolName}`);
  }

  // ── ai-brain plugin tools (memory.*) — first in the chain ──
  if (isBrainTool(toolName)) {
    const brain = getBrain();
    if (!brain) throw new Error('ai-brain plugin not loaded');
    const result = await brain.callTool(toolName, args, identity);
    return { text: JSON.stringify(result.content ?? {}), isError: !!result.isError };
  }

  // ── Server-side tools ──
  if (toolName === 'bridge.list') {
    const bridgeList = [...bridges.entries()].map(([id, info]) => ({
      id,
      clientIp: info.clientIp,
      clientPort: info.clientPort,
      displayName: `${info.clientIp}:${info.clientPort} (${id.slice(0, 8)})`,
      tools: info.tools.length,
      toolNames: info.tools.map((t) => t.name),
      connectedForMs: Date.now() - info.connectedAt,
    }));
    return { text: JSON.stringify(bridgeList, null, 2) };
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
  const bridgeId = toolToBridge.get(toolName);
  if (!bridgeId) {
    if (bridges.size === 0) throw new Error('No bridge connected');
    throw new Error(
      `No bridge registered for tool '${toolName}' (${bridges.size} bridge(s) connected - use bridge.list to see all)`,
    );
  }
  const result = await callBridge(toolName, args);
  return { text: typeof result === 'string' ? result : JSON.stringify(result) };
}
