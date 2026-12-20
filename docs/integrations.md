# 后端接入

## Unity / Godot Bridge

Server 通过同一端口的 WebSocket 接收 Bridge 注册工具并转发调用。Bridge 是独立工程，不在本仓库内。连接前确认 Server 的 `ip`/`port` 与 Bridge 配置一致，并用 `/health` 检查连接。

- Unity companion：[SimpleMCPBridge_Unity](https://github.com/redcool/SimpleMCPBridge_Unity)
- Godot Bridge：见工作区维护的 `SimpleMcpBridge_Godot` 工程
- 通过 `register_tools` 动态注册；工具数量和名称由 Bridge 版本、平台和条件编译决定，不要在本仓库文档中写死数量。
- 场景对象寻址等 Bridge 行为以对应 Bridge 的 README 和 `tools/list` schema 为准。

本仓库没有重新验证 Unity/Godot 编辑器端到端链路；历史验证记录不能替代当前实测。

## BlenderMCP

源码位于 `src/blender/`，由 `blenderTools.ts` 统一注册基础、高级、manifest 和 walk 工具；`blenderAdapter.ts` 负责多实例选择和结果归一化。

Server 作为 MCP Client 启动 `mcpServers` 中的 stdio 子进程；适配器工具以 `<toolsPrefix>.<tool>` 暴露。Blender Add-on、Blender 进程和 adapter 是三层独立状态，均需检查。

最低配置示例（版本仅为工作区历史实测值，使用前请复核上游）：

```json
"mcpServers": [
  { "name": "blender", "command": "uvx", "args": ["blender-mcp@1.9.1"], "toolsPrefix": "blender" }
]
```

接入步骤：

1. 按 BlenderMCP 版本说明安装并启用 Add-on。
2. 启动 Blender 的 Add-on socket（默认本机端口通常为 9876；实际以 Add-on 配置为准）。
3. 配置 `mcpServers`，重启 Server。
4. `GET /health` 查看 adapter，再用 `tools/list` 确认工具，最后做一个无破坏查询。

多实例时，每个 Blender 窗口、socket 端口、adapter 条目和 `toolsPrefix` 必须一一对应。仓库脚本 `scripts/start-blender-instance.ps1` 是本机辅助脚本，默认路径和版本是环境特定值，使用 `-BlenderExe` 覆盖。

### Blender 工具路由限制

基础模板、高级、导出 manifest/compare 和 walk setup 现在都暴露 `adapter` 参数，并经共享路由选择指定前缀；省略时按配置顺序选择第一个健康适配器。指定的前缀没有在线 `execute_blender_code` 工具时会明确失败，不会静默切换到其他实例。

`evalEnabled=false` 时内置 Blender 工具和外部任意代码执行工具都会被隐藏并拒绝。Blender Python 执行权限等同于 Blender 进程用户权限。

## 不要把历史实测当保证

Blender Action/manifest 脚本已在本机 Blender 5.2.0 `--background --factory-startup` 隔离场景验证；这不等于当前 Add-on socket、真实用户资产、导出轴向或 Unity/Godot/Unreal 导入回归已验证。

## Unreal MCP（已实现）

源码分层已完成并有两套执行路径：`src/unreal/` 是工具契约层，统一走 `unrealAdapter.ts` 的 `execute_python` dispatcher（Python fallback）；`unreal5/` 是可选 `MCPUnrealBridge` C++ 插件源码，提供原生操作与检查（需要时编译进 UE 工程）。

### 工具分组（34 个）

- 状态：`unreal.health` / `unreal.capabilities` / `unreal.project.info` / `unreal.level.snapshot`
- 资产/job：`unreal.asset.manifest` / `import_status` / `validate`、`unreal.job.status` / `wait`
- Level/Actor/材质/动画：`unreal.level.open` / `save`、`unreal.actor.spawn` / `transform`、`unreal.material.inspect`、`unreal.animation.list` / `play`
- Model：`unreal.model.create_primitive` / `transform_actor` / `delete_actor` / `batch_create_primitives` / `assign_material` / `inspect*`
- Pipeline：`unreal.pipeline.validate` / `compare_manifest` / `smoke_test` / `snapshot`
- Fracture：`unreal.fracture.export_meshes` / `vat` / `alembic` / `skeletal` / `manifest` / `validate`

### 接入前置条件

1. `config.json` 的 `mcpServers` 配置 `unreal` 条目：`transport: "streamable-http"`、`url: http://127.0.0.1:<port>/mcp`、`toolsPrefix: "unreal"`。
2. UE 编辑器侧启动 Unreal MCP Toolkit 并监听对应端口（`ModelContextProtocolSettings` 配置端口/路径/自启动）。
3. 需要 C++ 原生操作时，把 `unreal5/` 的 `MCPUnrealBridge` 插件同步进 UE 工程 `Plugins/` 并用对应 UE 版本编译（参考 `unreal5/Scripts/sync-to-ue-project.ps1` 与 `build-plugin.ps1`）。

### 写操作与路由限制

所有写工具要求 `confirm=true` 或 `dryRun=true`；统一沿用 `evalEnabled`、`allowedTools`、显式 adapter 选择和不自动重试语义。`toolsPrefix` 指定前缀没有在线 `execute_python` 工具时会明确失败，不会静默切换到其他实例。真实破碎流水线实测记录见 [Unreal 破碎流水线](unreal-fracture-pipeline.md)。

## GamRef MCP（游戏 UI 参考库，远程 MCP）

- 产品：https://gamref.com （GitHub `itsjcole/gamref-mcp` 仅为安装元数据，不含源码；官方 MCP Registry 名称 `com.gamref/gamref`、`io.github.itsjcole/gamref`）。
- 远程 MCP 地址：`https://gamref.com/api/mcp`（Streamable HTTP + OAuth 2.1，动态客户端注册/PKCE，无 API Key 方式）。
- 内容：10 万+ 已上线游戏 UI 截图 + 工程 Spec（Design Tokens、层级树、九宫格、状态机、引擎说明）；工具包括 `search_games`、`get_pattern_summary`、`find_patterns`、`list_game_screens`、`get_screen_spec`、`get_screen_image`、`get_game_style`、`get_reusable_components`、`get_game_flow`。
- 限制：**远程 MCP 是 Pro 功能**（Project Pack $5.99/7 天、Monthly $9、Yearly $49、Lifetime Launch $59 起；以官网价格为准），免费仅能浏览网站；公平使用额度站点写 60 次/分、1500 次/日（中文 llms-zh 写 30 次/分、1000 次/日，按更保守值理解）。
- 鉴权：未登录请求返回 `401` + `WWW-Authenticate: Bearer resource_metadata="https://gamref.com/.well-known/oauth-protected-resource"`；OAuth 元数据与端点正常。Glama 目录连接器最近两次健康检查显示异常（可能缺少可用测试 OAuth/Pro 凭证，不能仅据此判定服务不可用）。
- 接入方式：hub 的 `mcpAdapter` 支持远程 Streamable HTTP，但当前尚未实现原生 OAuth 交互；默认用 `mcp-remote` 作为 OAuth stdio 代理，再由 hub 以 `mcpServers` 接入（工具前缀 `gamref`）：

```json
{
  "name": "gamref",
  "command": "D:/Program Files/nodejs/npx.cmd",
  "args": ["-y", "mcp-remote@0.19.0", "https://gamref.com/api/mcp"],
  "toolsPrefix": "gamref",
  "enabled": false
}
```

  首次启用需要：订阅 GamRef Pro → 把 `enabled` 改为 `true` 并重启 hub → 浏览器完成 OAuth（`mcp-remote` 会把 token 存在本机 `~/.mcp-auth`）→ hub adapter 拉取 `gamref.*` 工具。`enabled:false` 是避免未订阅/未授权时反复弹浏览器或重连噪声。
- hub 默认 `gateway` 瘦身模式不会在 `tools/list` 列出 `gamref.*`；用 `tools.catalog({prefix:"gamref"})` + `tools.call`，或客户端请求 `?profile=gamref`。新增内置 profile：`gamref: ['server.*','bridge.*','gamref.*']`。
- 图片结果：adapter 的 `get_screen_image` 等返回图片块时，hub 会保存到 `mcp-media/` 并返回本地路径（当前 hub 工具结果文本化，不内联图片）。
- 替代方案：GameFeelings MCP（`https://gamefeelings.web.app/mcp`，免费计划 + OAuth 或个人 `Bearer gfk_…` token，工具 `search_clips`/`get_clip`/`get_implementation_brief` 等）更偏截图/视频参考；hub 的远程 adapter 已支持 `headers`，可跳过 `mcp-remote` 直接接入，但 GamRef 的 Spec 结构更适合工程实现。

## SimpleAIBrain（记忆系统）

位置：`../SimpleAIBrain`（与 hub 同级，非本仓库代码）。hub 经 `src/pluginHost.ts` 动态加载 `<aiBrain.path>/dist/index.js`，对外提供 `memory.*` 工具（save/search/context/submit_session/stats/whoami/edit）。

- 身份与凭据：工作区登记后生成 `.brain.json`（studio / member / agent_label / token）。调用 `memory.*` 时把 token 作为**工具参数 `_brainToken`** 传入，不是 HTTP Bearer 头。
- 加载失败 = 优雅降级：路径缺失、构建产物不存在或契约不符只记一条警告，hub 照常启动、只是没有 `memory.*`。配置见 [配置与安全](configuration.md)「aiBrain 插件」。
- 记忆归属按身份隔离：`agent` 作用域只有同一身份可见，跨工作区内容不要共用身份存。
- 凭据与数据已在 `.gitignore` 排除：`.brain.json`、`data/`、`member-credential.json`。