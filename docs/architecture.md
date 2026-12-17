# 架构与目录

## 运行时边界

```text
AI client --MCP Streamable HTTP/SSE--> server.ts
                                      ├─ tools.ts：合并工具清单
                                      ├─ toolDispatch.ts：MCP 与 /rpc 共用的唯一工具分发与门控层
                                      ├─ bridgeState.ts：Bridge 状态、路由、pending 请求
                                      ├─ mcpAdapter.ts：外部 MCP 子进程/HTTP（stdio 或 streamable-http）
                                      ├─ src/blender/：Blender adapter、模板、高级、manifest、walk 和 Action 兼容层
                                      ├─ src/unreal/：Unreal MCP adapter 分层（工具契约 + Python dispatcher 路由）
                                      ├─ unreal5/：Unreal 源码目录（MCPUnrealBridge C++ 插件 + Python + 同步/构建脚本）
                                      ├─ pluginHost.ts：ai-brain 插件动态加载（../SimpleAIBrain → memory.*）
                                      └─ ab.ts：AssetBundle 文件中转
Unity/Godot Bridge --WebSocket----------------^
```

`src/index.ts` 只负责启动 `server.main()`；Server 的 HTTP 和 WebSocket 共用端口（默认 45678）。外部 adapter 的 stdio / HTTP 是 Server 作为 MCP Client 的下游连接，不是 AI 客户端连接本 Server 的方式。

## 工具合并与路由

`getMergedTools()` 按服务端工具、adapter、内置 Blender 工具、Unreal 工具、Bridge 工具合并，并按名字去重；adapter 命名空间优先。`allowedTools` 过滤暴露清单（支持 `scene.*` 这类前缀通配），并在 `dispatchTool()` 执行时再次校验。同一工具名被多个 Bridge 注册时，工具描述带 `[conflict: ...]` 标注，直接调用会被拒绝，需用 `bridge.call` 指定 `target`。

工具可携带 MCP annotations（`readOnlyHint` / `destructiveHint` 等，外部 adapter 的 annotations 会透传）。MCP 的 `CallToolResult` 对 JSON 对象结果同时提供 `content` 文本和 `structuredContent`；超长结果可由 `limits.maxToolResultChars` 截断并附带提示。`server.status` 工具汇总版本、门控、Bridge、adapter、冲突和 brain 状态；`docs/` 下的核心工作流文档通过 MCP resources（`simplemcp://docs/*`）暴露。

MCP 路径（`/mcp-stream`、`/sse`）与 `/rpc` 都只调用 `dispatchTool()`，因此工具范围、`evalEnabled` 和 `allowedTools` 门控一致。`version.ts` 从 `package.json` 读取版本，供 `serverInfo`、`/rpc initialize`、brain 上下文和外部 MCP client 使用。

`evalEnabled=false` 同时隐藏并拒绝 `editor.eval`、危险 adapter 工具和内置 Blender 代码执行工具。不要把“列表隐藏”当作唯一安全边界；`dispatchTool()` 在调用路径也执行检查。

## 目录约定

| 路径 | 用途 |
|---|---|
| `src/` | TypeScript 运行时源码 |
| `src/toolDispatch.ts` | 统一工具分发：MCP 与 /rpc 共用；集中处理路由、evalEnabled、allowedTools 和错误 |
| `src/version.ts` | 版本单一来源：从 package.json 读取版本与 server 名称 |
| `src/resources.ts` | MCP resources：只读白名单方式暴露 `docs/` 下的核心工作流文档 |
| `src/pluginHost.ts` | ai-brain 插件宿主：动态加载 `../SimpleAIBrain/dist/index.js`，注册 `memory.*`、`/brain/*` 路由与工具事件；加载失败优雅降级 |
| `src/unreal/` | Unreal 适配器工具契约（health/capability/asset/pipeline/fracture/model）与统一 Python dispatcher 路由 |
| `unreal5/` | Unreal 侧源码：`MCPUnrealBridge` C++ 插件、Python fallback、构建/同步脚本；UE 工程引用此目录 |
| `../SimpleMCPBridge_Unity` | Unity Bridge 组件（同级目录，UPM 包，非本仓库代码） |
| `../SimpleMCPBridge_Godot` | Godot Bridge 组件（同级目录，addons 插件，非本仓库代码） |
| `../SimpleAIBrain` | 记忆系统组件（同级目录，ai-brain 插件，非本仓库代码） |
| `tests/` | Node test 回归、源码静态检查和需外部服务的 E2E 脚本 |
| `docs/` | 当前指南与专题文档；`docs/archive/` 只放历史快照 |
| `scripts/` | 外部工具/Blender 启动辅助脚本 |
| `testTools/` | 人工或平台测试辅助脚本 |
| `mcp-media/` | adapter 返回的截图等运行产物，忽略提交 |
| `ab-cache/` | AssetBundle 运行缓存，忽略提交 |
| `dist/` | TypeScript 构建产物，忽略提交 |
| 根目录 `*.blend`、临时 Python | 工作素材；除非明确是测试夹具，不应混入 Server 提交 |

## 当前入口

- `GET/POST /mcp-stream`：推荐 MCP 传输。
- `GET /sse` + `POST /mcp?sessionId=...`：兼容 SSE。
- `POST /rpc`：直接 JSON-RPC，主要供脚本和测试。
- `GET /health`：状态检查。
- WebSocket：Bridge 连接。