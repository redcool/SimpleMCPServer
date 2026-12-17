import { callUnrealOperation, type UnrealAdapterDependencies } from './unrealAdapter.js';

export interface UnrealModelTool {
  name: string;
  description: string;
  operation: string;
  inputSchema: Record<string, unknown>;
  write: boolean;
}

const adapter = { type: 'string', minLength: 1, description: 'Configured Unreal adapter prefix.' };
const confirm = { type: 'boolean', description: 'Required for write operations.' };
const vec = { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 };
const primitive = { type: 'string', enum: ['cube', 'sphere', 'cylinder', 'cone', 'plane'] };

const TOOLS: UnrealModelTool[] = [
  {
    name: 'unreal.model.create_primitive',
    description: 'Create a basic Unreal primitive StaticMeshActor with explicit transform.',
    operation: 'model_create_primitive',
    write: true,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['primitive', 'label', 'location'],
      properties: {
        adapter,
        primitive,
        label: { type: 'string', minLength: 1 },
        location: vec,
        rotation: vec,
        scale: vec,
        dryRun: { type: 'boolean' },
        confirm,
      },
    },
  },
  {
    name: 'unreal.model.transform_actor',
    description: 'Update an Unreal level actor transform.',
    operation: 'model_transform_actor',
    write: true,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['actor'],
      properties: {
        adapter,
        actor: { type: 'string', minLength: 1 },
        location: vec,
        rotation: vec,
        scale: vec,
        dryRun: { type: 'boolean' },
        confirm,
      },
    },
  },
  {
    name: 'unreal.model.delete_actor',
    description: 'Delete one Unreal level actor by label or path.',
    operation: 'model_delete_actor',
    write: true,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['actor'],
      properties: {
        adapter,
        actor: { type: 'string', minLength: 1 },
        dryRun: { type: 'boolean' },
        confirm,
      },
    },
  },
  {
    name: 'unreal.model.batch_create_primitives',
    description: 'Create multiple uniquely labelled Unreal primitive actors.',
    operation: 'model_batch_create_primitives',
    write: true,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['items'],
      properties: {
        adapter,
        items: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            required: ['primitive', 'label', 'location'],
            properties: {
              primitive,
              label: { type: 'string', minLength: 1 },
              location: vec,
              rotation: vec,
              scale: vec,
            },
          },
        },
        dryRun: { type: 'boolean' },
        confirm,
      },
    },
  },
  {
    name: 'unreal.model.assign_material',
    description: 'Assign an existing material asset to an actor mesh component.',
    operation: 'model_assign_material',
    write: true,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['actor', 'materialPath'],
      properties: {
        adapter,
        actor: { type: 'string', minLength: 1 },
        materialPath: { type: 'string', minLength: 1 },
        dryRun: { type: 'boolean' },
        confirm,
      },
    },
  },
  {
    name: 'unreal.model.inspect_native',
    description: 'Inspect Static Mesh metadata through the UE C++ bridge when available.',
    operation: 'model_inspect_native',
    write: false,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { adapter, assetPath: { type: 'string' }, actor: { type: 'string' } },
    },
  },
  {
    name: 'unreal.model.inspect_actor_native',
    description: 'Inspect a level actor through the UE C++ bridge.',
    operation: 'model_inspect_actor_native',
    write: false,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['actor'],
      properties: { adapter, actor: { type: 'string', minLength: 1 } },
    },
  },
  {
    name: 'unreal.model.inspect',
    description: 'Inspect a StaticMesh asset or level actor without modifying it.',
    operation: 'model_inspect',
    write: false,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { adapter, assetPath: { type: 'string' }, actor: { type: 'string' } },
    },
  },
];

export function getUnrealModelTools() {
  return TOOLS.map((t) => ({
    ...t,
    description: t.write
      ? `${t.description} Write operation: preview with dryRun=true, then execute with confirm=true.`
      : t.description,
    inputSchema: {
      ...t.inputSchema,
      properties: { ...((t.inputSchema.properties ?? {}) as Record<string, unknown>) },
    },
    annotations: { readOnlyHint: !t.write, ...(t.write ? { destructiveHint: true } : {}) },
  }));
}

export function isUnrealModelTool(name: string): boolean {
  return TOOLS.some((t) => t.name === name);
}

export async function runUnrealModelTool(
  name: string,
  args: Record<string, unknown>,
  deps?: UnrealAdapterDependencies,
): Promise<string> {
  const t = TOOLS.find((x) => x.name === name);
  if (!t) throw new Error('unknown Unreal model tool: ' + name);
  if (t.write && args.dryRun !== true && args.confirm !== true) {
    throw new Error('write operation requires confirm=true or dryRun=true');
  }
  return callUnrealOperation(t.operation, args, deps);
}

export async function callUnrealModelMcp(
  name: string,
  args: Record<string, unknown>,
  deps?: UnrealAdapterDependencies,
) {
  try {
    return { content: [{ type: 'text' as const, text: await runUnrealModelTool(name, args, deps) }] };
  } catch (e) {
    return {
      content: [{ type: 'text' as const, text: JSON.stringify({ error: e instanceof Error ? e.message : String(e) }) }],
      isError: true,
    };
  }
}

export async function callUnrealModelRpc(
  id: unknown,
  name: string,
  args: Record<string, unknown>,
  deps?: UnrealAdapterDependencies,
) {
  try {
    return {
      jsonrpc: '2.0',
      id,
      result: { content: [{ type: 'text' as const, text: await runUnrealModelTool(name, args, deps) }] },
    };
  } catch (e) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: e instanceof Error ? e.message : String(e) },
    };
  }
}
