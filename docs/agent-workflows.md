# Agent 工作流入口

> 本文档由 MCP resource `simplemcp://docs/agent-workflows` 提供。工具名与参数以 `tools/list` 的实际返回为准。

## 0. 开始前：先看状态

1. 调用 `server.status`：一次拿到版本、`evalEnabled`、工具数、已连 bridge、adapter、跨桥工具冲突和记忆插件状态。
2. 需要完整工具名时调用 `bridge.list`（`detail=true` 才返回长列表）。
3. 工具调用失败先看返回的 `hint`；常见错误的下一步见文末。
4. 需要低延迟连续游玩时，用帧循环 + 桥侧攻略：`game.loop.start` → `game.loop.digest`（事件/UI/信号摘要）→ LLM 写 JSON 攻略并 `game.skill.save`/`run` → 桥帧循环执行 `game.skill.*`；见 [帧级游玩架构](frame-pilot.md)。攻略保存在 Unity 工程根目录 `AgentStrategies/`（与 Assets 同级）。
5. 工具太多时可在请求上加 `?profile=<name>` 或请求头 `x-mcp-profile: <name>` 只暴露所需子集；内置预设 `gateway` / `minimal` / `full` / `unity` / `blender` / `unreal` / `houdini` / `uiforge` / `gamefeelings` / `ftengine` / `assetvault` / `desktop` / `memory`，也可在 `config.json` 的 `toolProfiles` 自定义/覆盖；`defaultToolProfile` 可设置未显式指定时的默认 profile（推荐 `gateway`）。未连接的 Blender/Unreal 业务工具默认不列出（`exposeDisconnectedEngineTools=true` 可恢复）。
6. 合并/网关模式：`gateway` profile 只列出 `server.status`、`server.reconnect`、`bridge.list`、`bridge.call`、`tools.catalog`、`tools.call` 6 个工具。先用 `tools.catalog({prefix?,search?,detail?})` 查工具名与说明（`detail=true` 返回 inputSchema），再用 `tools.call({name, arguments})` 调用任意允许的工具。`tools.call` 仍受 `allowedTools`、`evalEnabled` 与当前 profile 嵌套限制（gateway 下可调用全部允许工具；普通 profile 下嵌套调用仍受该 profile 限制）。需要直接工具名时用 `?profile=full` 或具体 profile。
7. 重连工具：`server.reconnect`（或 HTTP `POST /reconnect`）随时可调用——已连接时关闭活动 MCP 会话让客户端自动重连并刷新 `tools/list`；未连接时直接安全返回（计数 0）。需要同时让 bridge WebSocket 断开重连时传 `bridges=true` / `/reconnect?bridges=1`；Unity bridge 约 1.5 秒自动重连。
8. 游戏 UI 制作（免费开源）：UIForge MCP（MIT，本地运行，无云调用）通过 `mcpServers` 以 `uiforge.*` 工具注册。适合本地生成/编辑 HUD、按钮、进度条、槽位、面板、9-slice、PBR 材质并导出 Unity/Unreal/Godot；**工具较多（game toolset 约 92 个），默认 gateway 下请用 `tools.catalog({prefix:"uiforge"})` + `tools.call` 按需调用**，不要用完整 profile 把 3 万+ tokens 全部塞进上下文。详见 [integrations.md](integrations.md)「UIForge MCP」。
9. 游戏 UI 参考（免费托管）：GameFeelings MCP 免费计划可用（非开源，托管服务）；token 配好后工具以 `gamefeelings.*` 注册。常用 `search_clips`、`get_clip`、`get_implementation_brief`、`list_games`；图片结果保存到 `mcp-media/` 并返回路径。未配置 token 时本地 adapter 保持 disabled；配置见 [integrations.md](integrations.md)「GameFeelings MCP」。
10. FTEngine（外部 stdio adapter）：15 个实时工具 `ftengine.*`，先调用 `ftengine.health` 看桥接/浏览器会话状态；浏览器游戏/Demo 加 `?ftmcp=1` 连接 `127.0.0.1:45710`。未连接浏览器时 health 仍返回 `ok:true, connected:false`。详见 [integrations.md](integrations.md)「FTEngine MCP」。
11. AssetVault（内置模块，`assetvault.*`）：只有配置了本机 `assetRoots` 或 `FT_SHARED_ASSETS_ROOT` 才列出；8 个工具（stats/list_packs/search/get_bounds/list_ui_sprites/get_preview/audit_glb/reload_index）。所有返回路径均为相对路径；不要把私有资产或本地索引提交入仓；详见 [integrations.md](integrations.md)「AssetVault」。
12. 音频/音乐：YuE2 Studio 暂无官方 MCP，等待 SoundGenPrj 简化 CLI 信息后再接入；当前不猜测协议，预留标准 adapter/profile 扩展位。
13. Desktop Pilot（独立插件，默认关闭）：配置 `desktopPilot.enabled:true` + `path` 并重启 hub 后出现 `desktop.*` 工具；默认 `dry-run`，`drive` 需 `set_mode({mode:"drive",confirm:true})`；`task.run` 需本机 SimpleInfer 网关运行。Unity Bridge 仍负责游戏内控制。
14. 共享本地推理（SimpleInfer）：独立 sidecar，默认 `http://127.0.0.1:11435`，profile `fast/vision/vision-hq/planner/embed`；Unity Bridge 用 `SimpleInferClient.cs` 薄客户端直连，不经过 hub 热路径；详见 `docs/inference-gateway.md`。
15. 动作生成/自动绑定/视频动补（AIGenAnimPrj，独立工具仓库）：<https://github.com/redcool/AIGenAnimPrj.git>；测试 UniMate 文本→动作、自动绑定与 Motion2MixamoRig 视频动补时按其 `README.md`、`docs/快速上手.md`、`docs/动补操作手册.md` 操作；它不是 hub 内置 adapter，权重/输出不入库。详见 `docs/integrations.md` 的 AIGenAnimPrj 节。

## 1. Unity / Godot 场景

1. 确认 `server.status.bridges` 非空；没有 bridge 时先在编辑器加载对应 Bridge（Unity 用 MCPBridge 组件，Godot 用 addons 脚本）。
2. 只读查询优先：`scene.get_hierarchy` 等 `scene.*` 工具（具体名称以 `tools/list` 为准）。
3. 修改场景后重新查询验证结果；`editor.eval` 与危险 adapter 工具只在 `evalEnabled=true` 时可用。
4. Unity 与 Godot 同时在线时可能出现同名工具（例如 `camera.screenshot`、`input.*`）：工具描述会标注 `[conflict: ...]`，直接调用会被拒绝；用 `bridge.call` 的 `target=<bridgeId>` 明确指定桥。

## 2. Blender 建模

1. 查状态：`blender.health`，需要场景摘要时用 `blender.get_scene_info`。
2. 建模：`blender.mesh.primitive`、`blender.material.pbr`、`blender.mesh.boolean`、`blender.rig.humanoid`、`blender.body.build` 等 curated 工具。
3. 校验：`blender.rig.validate`、`blender.rig.weights.validate`、`blender.anim.loop_check`、`blender.uv.check`。
4. 预览：`blender.get_viewport_screenshot`（结果图片保存到 `mcp-media/` 并返回路径，不要把图片当作文本处理）。
5. 导出：`blender.scene.export`（preset 可选 unity / unreal / godot）；导出后用 `blender.asset.validate` 或 `blender.export.validate` 检查 manifest。
6. 多实例（`blender` 与 `blender2`）时，在工具参数里传 `adapter`；不传则用第一个可用实例。

## 3. Unreal

1. 查状态：`unreal.health`、`unreal.capabilities`、`unreal.project.info`。
2. 只读：`unreal.level.snapshot`、`unreal.asset.manifest`、`unreal.model.inspect`、`unreal.pipeline.snapshot`。
3. 写操作：先传 `dryRun=true` 预览，确认后再传 `confirm=true` 执行（`unreal.model.*`、`unreal.actor.*`、`unreal.fracture.export_*` 等）。
4. 校验：`unreal.pipeline.validate`、`unreal.fracture.validate`；导出产物以 manifest 和校验结果为准，不凭口头声明判断成功。

## 4. 记忆系统（SimpleAIBrain，可选）

- 身份令牌由调用方作为工具参数 `_brainToken` 传入，不要写入记忆正文或日志。
- 常见调用：`memory.context`（按任务主题注入上下文）、`memory.search`、`memory.save`、`memory.whoami`。
- 本工作区未登记时先按 `docs/projects-bridge-guide.md` 与 SimpleAIBrain 的 `enroll` 流程登记。

## 5. 常见错误与下一步

| 错误特征 | 含义 | 下一步 |
|---|---|---|
| `No bridge connected` | 没有 WebSocket 桥连接 | 启动 Unity/Godot 并加载 Bridge 组件；再看 `server.status` |
| `No bridge registered for tool` | 桥在线但没注册该工具 | 看 `bridge.list(detail=true)` 或 `server.status` 确认工具名 |
| `registered by multiple bridges` | 多个桥同名工具冲突 | 用 `bridge.call` 指定 `target=<bridgeId>` |
| `evalEnabled=false` | 代码执行类工具被门控 | 确有必要再改 `config.json` 并重启 |
| `not allowed (allowedTools)` | 工具不在白名单 | 调整 `allowedTools`，支持 `scene.*` 这类前缀通配 |
| `confirm=true or dryRun=true` | 写操作缺少确认 | 先 `dryRun=true`，再 `confirm=true` |
| `no connected ... adapter` | 外部 MCP adapter 未连接 | 看 `server.status.adapters`；启动对应引擎与 MCP/Add-on |
