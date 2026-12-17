// 集成测试用假外部 MCP 服务（stdio）。不访问磁盘、不执行真实引擎操作。
// 由 tests/server_integration.test.cjs 作为 mcpServers 子进程启动。
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const server = new Server(
  { name: 'fake-adapter', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'ping',
      description: 'Return pong.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    {
      name: 'echo',
      description: 'Echo text back.',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
    },
    {
      name: 'execute_code',
      description: 'Dangerous code-execution fixture (name matches danger suffix).',
      inputSchema: { type: 'object', properties: {} },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const name = request.params.name;
  const args = request.params.arguments ?? {};
  if (name === 'ping') return { content: [{ type: 'text', text: 'pong' }] };
  if (name === 'echo') return { content: [{ type: 'text', text: String(args.text ?? '') }] };
  if (name === 'execute_code') return { content: [{ type: 'text', text: 'EXECUTED' }] };
  return { content: [{ type: 'text', text: `unknown:${name}` }], isError: true };
});

await server.connect(new StdioServerTransport());
process.stdin.on('end', () => process.exit(0));
