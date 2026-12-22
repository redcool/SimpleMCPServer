import { getCachedConfig, isToolAllowedByPolicy } from './config.js';
import { getBrain } from './pluginHost.js';
import { bridges, toolToBridge, findBridgeToolConflicts } from './bridgeState.js';
import { getAdapterTools, isDangerAdapterTool } from './mcpAdapter.js';
import { getCuratedBlenderTools } from './blender/blenderTools.js';
import { getUnrealTools } from './unreal/unrealTools.js';
import { getUnrealAssetTools } from './unreal/unrealAssetTools.js';
import { getUnrealCapabilityTools } from './unreal/unrealCapabilityTools.js';
import { getUnrealPipelineTools } from './unreal/unrealPipelineTools.js';
import { getUnrealFractureTools } from './unreal/unrealFractureTools.js';
import { getUnrealModelTools } from './unreal/unrealModelTools.js';
import { getAssetVaultTools, isAssetVaultConfigured } from './assetvault/host.js';
import { getDesktopPilot } from './desktopPilotHost.js';
import type { ToolAnnotations } from './types.js';
// ── Server-side tools (bridge management) ──

export interface MergedTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: ToolAnnotations;
}

const SERVER_TOOLS: MergedTool[] = [
  {
    name: 'tools.catalog',
    description: 'Compact catalog of callable tools (gateway mode). Filter with prefix/search; detail=true returns inputSchema. Use tools.call to invoke a tool.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        prefix: { type: 'string', description: 'Tool name prefix, e.g. game or bridge' },
        search: { type: 'string', description: 'Case-insensitive substring in name/description' },
        detail: { type: 'boolean', description: 'Include inputSchema (default false)' },
        limit: { type: 'integer', description: 'Max entries (default 50, max 200)' },
      },
    },
  },
  {
    name: 'tools.call',
    description: 'Invoke any allowed tool by name with an arguments object (gateway meta-tool). Enforces allowedTools/evalEnabled and engine availability.',
    annotations: { destructiveHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tool name, e.g. game.get_state or bridge.list' },
        arguments: { type: 'object', description: 'Tool arguments (default {})' },
      },
      required: ['name'],
    },
  },
  {
    name: 'server.reconnect',
    description: 'Reconnect anytime: closes active MCP sessions so clients auto-reconnect and reload tools/list; if nothing is connected this is a safe no-op. Set bridges=true to also drop bridge WebSockets (Unity reconnects in ~1.5s).',
    annotations: { destructiveHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        bridges: { type: 'boolean', description: 'Also close bridge WebSocket connections (default false)' },
      },
    },
  },
  {
    name: 'bridge.list',
    description:
      'List connected bridge clients (IP, port, tool count). Pass detail=true to include each bridge\'s full tool names.',
    inputSchema: {
      type: 'object',
      properties: { detail: { type: 'boolean', description: 'Include full toolNames per bridge (default false).' } },
    },
    annotations: { readOnlyHint: true, idempotentHint: true },
  },
  {
    name: 'bridge.call',
    description: 'Direct a tool call to a specific bridge by its bridgeId (use bridge.list to get IDs)',
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'Bridge ID (full GUID from bridge.list)' },
        method: { type: 'string', description: 'Tool name to call on that bridge' },
        params: { type: 'object', description: 'Tool parameters (key-value pairs)' },
      },
      required: ['target', 'method'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  {
    name: 'server.status',
    description:
      'Compact server status: version, evalEnabled, allowedTools, tool/bridge/adapter/brain summary and cross-bridge tool conflicts. Prefer this over probing /health.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, idempotentHint: true },
  },
  {
    name: 'web.search',
    description: 'Search the web and return titles, URLs and snippets. Providers are configured server-side (serper/google/bing/duckduckgo).',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query' },
        maxResults: { type: 'number', description: 'Max results to return (1-10, default 5)', minimum: 1, maximum: 10 },
      },
      required: ['query'],
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
];

export function getMergedTools(profileName?: string): MergedTool[] {
  const cfg = getCachedConfig();
  const isAllowed = (name: string) => isToolAllowedByPolicy(name, cfg.allowedTools);
  // Named profiles slim the agent-facing tool surface. Unknown profile => empty list
  // (and dispatchTool rejects calls with the same name).
  let profilePatterns: string[] | undefined;
  if (profileName) {
    const profiles = cfg.toolProfiles ?? {};
    if (!Object.prototype.hasOwnProperty.call(profiles, profileName)) return [];
    profilePatterns = profiles[profileName];
  }
  const seen = new Set<string>();
  const merged: MergedTool[] = [];
  // Server-side tools first
  for (const tool of SERVER_TOOLS) {
    if (!isAllowed(tool.name)) continue;
    seen.add(tool.name);
    merged.push({ ...tool, inputSchema: tool.inputSchema ?? { type: 'object' } });
  }
  // Built-in AssetVault tools (public generic framework; root is local config/env only)
  if (isAssetVaultConfigured()) {
    for (const tool of getAssetVaultTools()) {
      if (!isAllowed(tool.name) || seen.has(tool.name)) continue;
      seen.add(tool.name);
      merged.push({ ...tool, inputSchema: tool.inputSchema ?? { type: 'object' } });
    }
  }
  // Desktop Pilot plugin tools (desktop.*) — only present when explicitly enabled
  const desktopPilot = getDesktopPilot();
  if (desktopPilot) {
    for (const tool of desktopPilot.getTools()) {
      if (!isAllowed(tool.name) || seen.has(tool.name)) continue;
      seen.add(tool.name);
      merged.push({ ...tool, inputSchema: tool.inputSchema ?? { type: 'object' }, annotations: tool.annotations as ToolAnnotations | undefined });
    }
  }
  // ai-brain plugin tools (memory.*) — M01 §3 #2:同一 allowedTools 门控
  const brain = getBrain();
  if (brain) {
    for (const tool of brain.getTools()) {
      if (!isAllowed(tool.name) || seen.has(tool.name)) continue;
      seen.add(tool.name);
      merged.push({ ...tool, inputSchema: tool.inputSchema ?? { type: 'object' } });
    }
  }
  // External MCP adapter tools (e.g. blender.*) — before bridge tools so the
  // prefix namespace wins over any bridge tool with a colliding name.
  const adapterTools = getAdapterTools();
  const adapterPrefixes = [...new Set(adapterTools.map((t) => (t.name.split('.')[0] || '').toLowerCase()))];
  const hasBlenderProvider = adapterPrefixes.some((p) => p.startsWith('blender'));
  const hasUnrealProvider = adapterPrefixes.some((p) => p.startsWith('unreal'));
  const showDisconnected = cfg.exposeDisconnectedEngineTools;
  // Unreal diagnostics stay visible so agents can probe a down adapter; operational
  // Unreal/curated Blender tools only appear once their provider is connected.
  const unrealAlways = new Set(['unreal.health', 'unreal.capabilities', 'unreal.project.info']);
  const unrealTools = [...getUnrealTools(), ...getUnrealAssetTools(), ...getUnrealCapabilityTools(), ...getUnrealPipelineTools(), ...getUnrealFractureTools(), ...getUnrealModelTools()]
    .filter((t) => showDisconnected || hasUnrealProvider || unrealAlways.has(t.name));
  for (const tool of [...adapterTools, ...unrealTools]) {
    // Code-execution tools hide from listings while evalEnabled=false
    if (!cfg.evalEnabled && isDangerAdapterTool(tool.name)) continue;
    if (!isAllowed(tool.name)) continue;
    if (!seen.has(tool.name)) {
      seen.add(tool.name);
      merged.push({ ...tool, inputSchema: tool.inputSchema ?? { type: 'object' } });
    }
  }
  // Curated Blender template, advanced, manifest and walk tools share one schema/router.
  if (cfg.evalEnabled && (showDisconnected || hasBlenderProvider)) {
    for (const tool of getCuratedBlenderTools()) {
      if (!isAllowed(tool.name) || seen.has(tool.name)) continue;
      seen.add(tool.name);
      merged.push({ ...tool, inputSchema: tool.inputSchema ?? { type: 'object' } });
    }
  }
  // Merge bridge tools; annotate source bridge and warn when multiple bridges register the same name
  const conflictOwners = new Map(findBridgeToolConflicts().map((c) => [c.tool, c.bridges] as const));
  for (const [_id, info] of [...bridges.entries()].reverse()) {
    for (const tool of info.tools) {
      if (!cfg.evalEnabled && tool.name === 'editor.eval') continue;
      if (!seen.has(tool.name)) {
        seen.add(tool.name);
        const targetId = toolToBridge.get(tool.name);
        const targetInfo = targetId ? bridges.get(targetId) : undefined;
        const sourceTag = targetInfo && targetId ? `[bridge: ${targetInfo.clientIp}:${targetInfo.clientPort} (${targetId.slice(0, 8)})] ` : '';
        const owners = conflictOwners.get(tool.name);
        const conflictTag = owners
          ? `[conflict: registered by ${owners.length} bridges (${owners.map((id) => id.slice(0, 8)).join(', ')}); call via bridge.call target=<bridgeId>] `
          : '';
        merged.push({ ...tool, description: sourceTag + conflictTag + tool.description, inputSchema: tool.inputSchema ?? { type: 'object' } });
      }
    }
  }
  if (profilePatterns) return merged.filter((t) => isToolAllowedByPolicy(t.name, profilePatterns));
  return merged;
}
