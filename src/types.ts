/**
 * Shared types for Unity SimpleMCPBridge_Unity communication.
 */

/** MCP tool annotations (hints for agents; see MCP ToolAnnotations). */
export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

/** Reference to a Unity GameObject returned from the bridge. */
export interface UnityObjectRef {
  instanceId: number;
  name: string;
  type: string;
}

/** JSON-RPC request sent to the Unity bridge. */
export interface MCPRequest {
  id: string;
  method: string;
  paramsJson: string;
}

/** JSON-RPC response from the Unity bridge. */
export interface MCPResponse {
  id: string;
  /** Raw JSON value of the result (stringified). */
  result?: string;
  /** Error message if the request failed. */
  error?: string;
}

/** A single node in the scene hierarchy tree. */
export interface HierarchyEntry {
  instanceId: number;
  name: string;
  active: boolean;
  position: [number, number, number];
  components: string[];
  children: HierarchyEntry[];
}

/** Create object parameters. */
export interface CreateObjectParams {
  name?: string;
  parentId?: number;
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number];
}

/** Set transform parameters. */
export interface SetTransformParams {
  instanceId: number;
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number];
}

/** Set component property parameters. */
export interface SetComponentPropertyParams {
  instanceId: number;
  componentType: string;
  propertyName: string;
  value: unknown;
}

/** Delete object parameters. */
export interface DeleteObjectParams {
  instanceId: number;
}

/** AI request sent from Bridge to Server. */
export interface AIRequest {
  type: 'ai_request';
  requestId?: string;
  prompt: string;
  context?: Record<string, unknown>;
  system?: string;
  messages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
}

/** AI response sent from Server to Bridge. */
export interface AIResponse {
  type: 'ai_response';
  requestId: string;
  text: string | null;
  error: string | null;
}
