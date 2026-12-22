# 配置与安全

## 配置来源

运行时读取根目录 `config.json`；可用环境变量 `SIMPLE_MCP_CONFIG` 指定另一份配置文件（集成测试和多实例用）；目标文件不存在时从 `config.json.template` 自动复制。`config.json` 被 Git 忽略，不能提交或在文档中输出真实密钥。模板必须与 `src/config.ts` 的新增字段同步。修改后重启 Server。

常用字段：

| 字段 | 作用 | 默认/注意 |
|---|---|---|
| `ip` / `port` | HTTP/WebSocket 监听地址和端口 | 代码默认 `127.0.0.1:45678`；模板是集成示例 |
| `allowedIps` | HTTP、WebSocket、`/ab` 和 `/brain/*` 来源白名单 | 缺失或空数组回退到 `127.0.0.1`、`::1` |
| `authToken` | AI-facing HTTP 的 Bearer 认证 | 覆盖 `/sse`、`/mcp`、`/mcp-stream`、`/rpc`、`/health`；`/ab` 与 `/brain/*` 仅受 `allowedIps` 保护；空值表示不启用；不要写入日志 |
| `allowedTools` | 工具名白名单（精确名或前缀通配，如 `scene.*`、`blender.rig.*`；`*` 表示全部） | 空数组表示不限制；非空时在工具列表与执行两侧同时生效 |
| `toolProfiles` | 命名工具子集：`{ "slim": ["bridge.list","server.status"], "unity": ["server.*","game.*","input.*"] }`；模式规则同 `allowedTools` | 请求时用 `?profile=slim` 或请求头 `x-mcp-profile: slim` 选择；未指定则用 `defaultToolProfile` 或完整列表；未知 profile 返回空列表并拒绝调用。内置预设：`gateway`（6 个工具：server.status/server.reconnect/bridge.list/bridge.call/tools.catalog/tools.call）、`minimal`、`full`（`*` 完整列表）、`unity`、`blender`、`unreal`、`houdini`、`uiforge`、`gamefeelings`、`ftengine`、`assetvault`、`memory`；配置可覆盖或扩展同名 profile |
| `assetRoots` | 字符串或字符串数组，默认空 | AssetVault 内置模块的本地资产根（取第一个非空项）；优先级高于环境变量 `FT_SHARED_ASSETS_ROOT`。只保存路径配置，不把私有资产/索引放进仓库；未配置时 `assetvault.*` 工具不列出 |
| `desktopPilot` | 对象，默认 `{enabled:false,path:""}` | 独立 Desktop Pilot 插件（`components/SimpleMCPDesktopPilot`）；仅 `enabled:true` 且提供 `path` 时加载，提供 `desktop.*` 工具；`gatewayUrl` 默认 `http://127.0.0.1:11435`；默认关闭/优雅降级 |
| `exposeDisconnectedEngineTools` | 布尔，默认 `false` | 默认只列出**已连接** adapter 的引擎专属工具：Blender curated 工具需有 blender* adapter 连接；Unreal 业务工具需有 unreal* adapter 连接（`unreal.health`/`capabilities`/`project.info` 始终保留用于探测）。设为 `true` 可恢复旧行为（无 adapter 也列出全部） |
| `defaultToolProfile` | 字符串，默认空 | 请求未带 `?profile=` / `x-mcp-profile` 时使用的默认 profile 名；推荐 `"gateway"`（约 5 个工具/≈0.5k tokens）或 `"unity"`，空 = 完整工具列表。客户端需要完整列表时用 `?profile=full` 或 `x-mcp-profile: full` |
| `evalEnabled` | 任意代码执行工具门控 | 建议不需要时设为 `false` |
| `encryption` / `encryptionKey` | Bridge 载荷 AES-256-CBC | 不是 TLS；不能替代网络层加密 |
| `limits` | body、上传、prompt、context、并发、参数大小与结果大小（`maxToolResultChars`，0 表示不限制） | 具体默认值见模板与 `config.ts`；超过结果上限时文本被截断并附带提示 |
| `llm` | AI 请求转发(渠道链:主渠道 + 最多 3 个 `fallbacks`) | 主渠道 key 可由 `LLM_API_KEY` 环境变量覆盖;回退渠道各带自己的 key(ollama 免 key) |
| `mcpServers` | 外部 MCP 子进程 | `enabled:false` 可临时停用；重启生效 |
| `webSearch` | `web.search` provider 顺序和超时 | 未配置凭据的 provider 会跳过 |

### llm 渠道链(换你信任的 LLM)

`llm` 段是**主渠道**；`llm.fallbacks`（可选，最多 3 条）是回退渠道。调用时按序尝试：主渠道失败（网络错、超时、4xx/5xx）自动换下一个，每次切换记一条 `[LLM] channel ... failed` 日志；全部失败抛聚合错误。对插件与工具完全透明。

- 任何 OpenAI 兼容服务都可作渠道：填 `baseUrl`（到 /v1 为止）+ `model` + `apiKey`。
- `provider: "ollama"`（或 baseUrl 含 ollama）走本地协议，免 key——数据不出机，信任上限。
- `LLM_API_KEY` 环境变量只覆盖**主渠道**；回退渠道必须在配置里自带 key。
- 启动日志打印生效链：`LLM enabled: 主模型 → fallbacks: 模型1, 模型2`。

```json
"llm": {
  "enabled": true,
  "baseUrl": "https://你的主渠道/v1",
  "model": "主模型",
  "apiKey": "主渠道key",
  "fallbacks": [
    { "baseUrl": "https://回退渠道/v1", "model": "回退模型", "apiKey": "回退key" }
  ]
}
```

## 访问边界

默认目标是本机使用。把 `ip` 设为 `0.0.0.0` 会扩大监听面，必须同时审查 `allowedIps`、`authToken`、防火墙和 `evalEnabled`。`/health` 也受访问控制。`/ab` 能读写 AssetBundle 缓存，来源白名单不可绕过。

`evalEnabled` 关闭时，列表中隐藏并在执行时拒绝：Unity `editor.eval`、名称匹配危险后缀的 adapter 工具，以及内置 Blender 模板/高级/导出工具。Blender 的任意 Python 执行等同于当前用户权限，只有可信环境才应开启。

## 外部 adapter

每个 `mcpServers` 条目包含 `name`、`command`，可选 `args`、`env`、`toolsPrefix`、`enabled`。子进程崩溃后会按 10/30/60/120 秒退避重连。adapter 在线只说明 MCP 子进程连通，不代表其后端应用（例如 Blender Add-on）健康；以 `/health.adapters`、工具调用和后端状态共同判断。

## aiBrain 插件(SimpleAIBrain)

`aiBrain.path` 指向 SimpleAIBrain 仓库；相对路径以本仓库根目录为基准解析（模板默认 `../SimpleAIBrain`，与同级组件约定一致），也可写绝对路径。启动时 `src/pluginHost.ts` 动态加载 `<path>/dist/index.js`，校验 `contractVersion=1` 后 init。**加载失败 = 优雅降级**：路径缺失、构建产物不存在或契约不符只记一条警告，hub 照常启动、只是没有 `memory.*` 工具。

- 可选 `aiBrain.dataDir` 覆写数据目录（缺省 `<path>/data`）。
- `passiveLog`：`enabled`（缺省开）、`tools` 通配清单（缺省 blender.*/bridge.call/unreal.*/web.search）、`maxParamChars`（缺省 2048）。工具调用成败都会以 fire-and-forget 方式喂给 brain 的 `onToolEvent`；`memory.*` 自身不进被动流水；敏感参数键（token/password/secret/apikey/authorization/credential）由 brain 侧打码。
- 身份：工具参数里的 `_brainToken` 会被 hub 摘除并交给 brain 解析为 `<studio>/<member>/<agent>` 身份；缺失或解析失败一律按访客（只读）处理。
- brain 注册的 HTTP 路由（`/brain/health`）由 pluginHost 统一分发。
- 停服时调用 brain `shutdown()`（flush 检索强化批）。
