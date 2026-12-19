export interface ReconnectResult {
  mcpSessionsClosed: number;
  bridgesClosed: number;
}

type ReconnectHandler = (delayMs: number, includeBridges: boolean) => ReconnectResult;

let reconnectHandler: ReconnectHandler | null = null;

/** Registered by server.ts once its MCP session maps and bridge map exist. */
export function setMcpReconnectHandler(handler: ReconnectHandler): void {
  reconnectHandler = handler;
}

/**
 * Request a reconnect: schedule closing active MCP sessions (clients auto-reconnect
 * and fetch a fresh tools/list) and optionally bridge WebSockets (bridges reconnect
 * themselves). Safe to call when nothing is connected (returns zeros).
 */
export function requestMcpReconnect(delayMs = 100, includeBridges = false): ReconnectResult {
  if (!reconnectHandler) return { mcpSessionsClosed: 0, bridgesClosed: 0 };
  return reconnectHandler(delayMs, includeBridges);
}
