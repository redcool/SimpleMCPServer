# AGENTS.md — SimpleMcpServer 项目知识库

> 开始任务前阅读本文件。凡涉及功能、协议、工具、配置、测试或运行方式的变更，完成后必须更新本文件，并修改“最后更新”。
>
> 最后更新：2026-12-25（0.0.13.32 文档同步：按当前代码核对并更新 `README.md` / `AGENTS.md` / `docs/README.md` / `docs/integrations.md` / `docs/agent-workflows.md`：补充 gateway 服务端工具、完整 profile 列表、Houdini/SimpleInfer/DesktopPilot 收编位置、AIGenAnimPrj 动作生成/自动绑定/视频动补外部仓库指向与测试入口；组件表区分同级仓库与 `components/`；补齐新增测试与文档索引）。此前 2026-12-23（DesktopPilot 设备占用提示：`drive` 模式启动 `overlay.ps1` 顶层置顶、不抢焦点提示窗口（显示“正在接管鼠标和键盘”、Esc 立即停止、租约倒计时），停止/Esc/到期自动关闭；`desktop.status.overlayActive` 可查；修复 Add-Type WinForms 引用；实测 hub 进入 drive 时 guard/overlay 均为 true、stop 后自动关闭；测试 54/54）。此前活动窗口裁剪：`capture.ps1` 支持 `-Scope activeWindow|screen`，默认活动窗口（失败回退全屏）+ `-MaxWidth` 1280；修复 Win32 前景窗口矩形获取；实测当前 Chrome 活动窗口 2504×1350→1280×690，`space:"image"` 映射正确；桌面 dry-run 任务 1301 tokens / 0.8s；SimpleInfer 3B vision 实测；新增 `docs/unity-fast-play.md` 双速操控规范（云端低频写技能、Unity 帧级执行、fast 本地模型；dc 工程当前未连接未做技能实测）。此前 2026-12-22 深夜 2（DesktopPilot 截图降 token：`capture.ps1` 支持 `-MaxWidth`（默认 1280，可配置 `captureMaxWidth`，0 关闭）等比缩放并返回原始尺寸/缩放比/屏幕偏移；`desktop.act` 支持 `space:"image"` 坐标自动映射回真实屏幕，`task.run` 提示词要求使用图片坐标；插件 dry-run 测试通过，当前屏幕会话锁定导致实时截图验证报 "The handle is invalid"，解锁后可复测）。SimpleInfer 速度优化：profile 拆分 `fast=qwen2.5:1.5b`（预热后 27–71ms）、`vision=qwen2.5vl:3b`（3B，整屏 4096×1158 视觉调用约 0.94–1.3s）、`vision-hq/planner=qwen3-vl:8b`；新增 `keepAlive=15m` 与启动后台预热 `warmupProfiles`；DesktopPilot dry-run 任务实测 27.3s → 0.94s、2176 tokens；下一步截图降分辨率/裁剪活动窗口进一步降 token）。此前 Houdini bridge 功能审查补齐：新增 `node.rename`、`node.flags`（bypass/display/render/template/lock/selectable，适配 Houdini 22 `hou.nodeFlag.Lock/Selectable`）、`node.list_types`（按分类/关键词发现节点类型）、`geometry.prims`（图元分页摘要）；Houdini 22 hython 实测全部通过；工具数 17→21）。此前组件收编：`SimpleInfer`、`SimpleMCPDesktopPilot`、`SimpleMCPBridge_Houdini` 已迁入本仓库 `components/` 子目录，旧同级目录与本地 git 历史备份在 `.trash/preserve-before-component-migration`（不入仓）；Godot/Unity/SimpleAIBrain 保持独立仓库不动；Houdini 22 接入：hub 本地 config 的 houdini adapter 已切到 `D:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe`；已安装 456.py 到 `D:/Users/Admin/Documents/houdini22.0/scripts/456.py`；实测 Houdini 22.0.429 / Python 3.13.10 headless adapter 17 工具与 health 正常；SimpleInfer 新增 `start.ps1` 一键启动 Ollama+网关；此前落地共享推理网关与 Desktop Pilot MVP：sibling `components/SimpleInfer`（`server.mjs`，OpenAI 兼容 + SSE + auth + profile + 队列/用量，端口 11435，已用 Ollama `qwen3-vl:8b` 实测 chat OK）；sibling `components/SimpleMCPDesktopPilot`（contractVersion 1 插件：默认 dry-run、desktop.status/observe/set_mode/act/task.run/task.status/stop、Windows 截图/输入 PowerShell、SimpleInfer 规划；已实测截图 4096x1158 与 dry-run 任务 done）；hub 新增 `src/desktopPilotHost.ts`、配置 `desktopPilot`（默认 `enabled:false`）、profile `desktop`、`tests/desktop_pilot.test.cjs`；Unity Bridge 新增 `Runtime/Infer/SimpleInferClient.cs` 薄客户端（未运行 Unity 编译）；测试 54/54；本机 config `desktopPilot.enabled:false`，当前 45678 hub 未重启加载新插件宿主）。此前 2026-12-21（新增共享本地推理网关设计 `docs/inference-gateway.md`：sidecar + OpenAI 兼容 + profile 路由 + 薄客户端 SDK；Unity Bridge / Desktop Pilot 共用 fast/vision/planner/embed；hub 不进入推理热路径，默认关闭；Ollama 便携包断点续传中（约 1.06/1.72GB，后台 pid 221028）。此前 Desktop Pilot 设计/估算：新增 `docs/desktop-pilot.md`（独立插件、默认关闭、类 aiBrain 加载、Unity Bridge 保持游戏内首选、安全模式/阶段计划）与 `docs/desktop-pilot-token-estimate.md`（云端视觉 token 估算与降本策略）；本机 Ollama 便携包开始下载到 `H:\AI\Ollama`（后台进行，完成后解压并拉取本地视觉模型）。此前 2026-12-20 本轮扩展：① FTEngine 标准 stdio adapter：本地 config 增加 `ftengine`（node cli.mjs --port 45710 --strip-prefix），新增 `ftengine` profile 与 `tests/ftengine_adapter.test.cjs`（临时端口 hub，15 工具 + health 离线 ok）；② AssetVault 通用框架以**内置模块**收编进 `src/assetvault/`（仅公共代码，无私有资产/索引；`config.assetRoots` / `FT_SHARED_ASSETS_ROOT`，启动动态扫描；`assetvault.*` 8 工具，profile，`tests/assetvault.test.cjs` 合成夹具；本机真实根实测 432 资产/392 GLB/120 UI/28 包/207 预览/0 warnings）；③ UI 参考：保留 UIForge（MIT 本地）与 GameFeelings（免费托管，enabled:false 待 token），排除付费 GamRef；音频 YuE2 仅留扩展位。当前 45678 hub 未重启，待安全时机加载本地 config/新构建；测试 52/52。此前 GameFeelings MCP 接入准备：确认服务在线、免费计划（5 小时重置额度），OAuth 2.1 或个人 token `Authorization: Bearer gfk_…`；仓库/连接器 MIT 但托管库非开源；hub 新增内置 `gamefeelings` profile，本地 config 以原生 streamable-http + headers 配置 `gamefeelings` adapter（enabled:false，待用户填 token），文档见 docs/integrations.md；未验证已认证工具调用。此前 用户决定排除付费 GamRef，只采用免费开源工具：已移除 gamref profile/config/文档；新增免费开源 UIForge MCP（GitHub TENETTE/uiforge-mcp，MIT，本地 uvx，`uiforge-mcp mcp --toolset game`，约 92 工具/3.9 万 tokens，由 hub gateway 隐藏按需调用），本地 config 新增 uiforge adapter，内置 `uiforge` profile；文档见 docs/integrations.md。此前 2026-12-19 Houdini GUI 操作：组件 `components/SimpleMCPBridge_Houdini` 新增 GUI bridge（`456.py`→`houdini_gui_bridge.py`，HTTP 127.0.0.1:28111，`hdefereval` 主线程执行），hython adapter 支持 `target=auto/gui/headless` 自动路由当前 GUI 或 headless；实机验证 GUI 节点创建/参数/几何/execute_python；本机已安装 `$HOUDINI_USER_PREF_DIR/scripts/456.py`。此前 Houdini 适配：新增 sibling 组件 `../SimpleMCPBridge_Houdini/houdini_mcp_server.py`（hython MCP stdio adapter：health/scene/file/node/parm/geometry/execute_python），hub 配置 `mcpServers` 增加 `houdini`，新增内置 `houdini` profile；测试 49/49。简化重连：新增 `server.reconnect` 工具与 `/reconnect` 端点——关闭活动 MCP 会话触发客户端自动重连并刷新工具列表，未连接时安全无操作；可选 `bridges=true` 断开 bridge 自动重连；`gateway` 现为 6 工具；测试 49/49。此前 2026-12-17 继续瘦身第四批：新增合并网关工具 `tools.call`/`tools.catalog` 与内置 `gateway`/`full` profile，5 工具入口替代 234 工具全量 schema（约 4.1 万 → 0.5k tokens）；`tools.call` 保持 allowedTools/evalEnabled 与嵌套 profile 门控；测试 48/48。此前第三批：`defaultToolProfile`、移除未使用变量；本地 config.json 已设 `defaultToolProfile: "gateway"` 并重启 hub 验证。继续瘦身第二批：hub 默认隐藏未连接 adapter 的引擎专属工具（Blender curated / Unreal 业务工具；Unreal health/capabilities/project.info 保留），`exposeDisconnectedEngineTools=true` 可恢复；审核/推送：hub 内置 `toolProfiles` 预设 `minimal/unity/blender/unreal/memory` 并合并配置覆盖；桥修复 Editor 双 tick、释放输入不再重置指针位置、UI 指纹含可交互元素、技能 512KB 上限/elapsed 记录、save 名称校验；帧级游玩第二批：桥侧新增 `game.loop.digest`（事件/UI/信号摘要）与 `game.skill.save/list/get/delete/run/stop/status` 声明式 JSON 攻略运行时，攻略本地存于 Unity 工程根 `AgentStrategies/`（与 Assets 同级），dc 实机验证登录→主城技能；hub 新增 `toolProfiles`（`?profile=` / `x-mcp-profile`）裁剪工具上下文并门控调用，`docs/frame-pilot.md`/configuration/agent-workflows/README 同步；测试 46/46。此前帧级游玩第一批：`game.loop.start/stop/status/frames/latest`、`game.hardware.set/state`、后台 WebSocket、稳定 BridgeId、重连 1.5s、默认关闭逐消息日志；`errorHint` Bridge disconnected；MCP resource `simplemcp://docs/frame-pilot`。此前 Agent 使用优化：`allowedTools` 前缀通配、跨桥冲突检测、annotations、hint+structuredContent、`server.status`、`bridge.list` 摘要、结果上限、MCP resources；0.0.13.15 统一工具分发/门控/版本来源/集成测试）

## 项目定位

> 2026-10-15：`callLLM` 支持渠道回退链（`llm.fallbacks`，≤3，按序尝试，对插件透明）。换信任的 LLM = 改 `config.json` 的 `llm` 段，见 docs/configuration.md「llm 渠道链」。

Node.js + TypeScript MCP Server：向 AI Agent 提供 MCP 工具；通过 WebSocket 转发 Unity/Godot Bridge；作为 MCP Client 接入外部 MCP Server（Blender/Unreal/Houdini/FTEngine/UIForge 等 adapter）；内置 AssetVault 与可选 DesktopPilot 插件；提供 SSE、Streamable HTTP、直接 JSON-RPC、认证/IP 白名单、资源限制、加密和危险工具门控、gateway 瘦身与随时重连。

本仓库不包含 Unity/Godot Bridge、Blender Add-on、SimpleAIBrain、AIGenAnimPrj 本体；Houdini/SimpleInfer/DesktopPilot 在 `components/` 随本仓库分发。

## 组件与路径约定

Unity/Godot Bridge、SimpleAIBrain 等独立组件与本仓库**同级**（同一个父目录）；Houdini、SimpleInfer、DesktopPilot 已收编在本仓库 `components/` 下（运行时仍独立）；AIGenAnimPrj 是外部动作生成/自动绑定/视频动补工具仓库，不是 hub 内置 adapter。文档只用相对路径，不写死本机绝对路径。本地目录名与远程仓库名一致。

| 组件 | 相对位置 | 远程仓库 | 作用 |
|---|---|---|---|
| SimpleMcpServer（本仓库） | `.` | https://github.com/redcool/SimpleMCPServer | hub：HTTP/WebSocket/MCP/RPC，端口 45678 |
| SimpleMCPBridge_Unity | `../SimpleMCPBridge_Unity` | https://github.com/redcool/SimpleMCPBridge_Unity | Unity Bridge，UPM 包，WebSocket 注册工具 |
| SimpleMCPBridge_Godot | `../SimpleMCPBridge_Godot` | https://github.com/redcool/SimpleMCPBridge_Godot.git | Godot Bridge，addons 插件，WebSocket 注册工具 |
| SimpleMCPBridge_Houdini | `components/SimpleMCPBridge_Houdini` | 随本仓库分发 | Houdini hython MCP stdio adapter；GUI 内 `456.py` 启动 HTTP bridge（127.0.0.1:28111），adapter 自动路由 GUI/headless，`mcpServers` 接入，工具前缀 `houdini.*` |
| FTEngine MCP | `../openGamePrj/FTEngine`（外部工作区） | 无（FTEngine 仓内） | 零依赖 stdio MCP adapter，15 个 `ftengine.*` 实时场景工具，桥接默认 127.0.0.1:45710；本机 `mcpServers` 已配置，重启 hub 后生效 |
| SimpleAIBrain | `../SimpleAIBrain` | https://github.com/redcool/SimpleAIBrain.git | 记忆系统（ai-brain 插件），提供 `memory.*`；凭据 `.brain.json` |
| SimpleInfer | `components/SimpleInfer` | 随本仓库分发 | 共享本地推理网关（OpenAI 兼容 + SSE + profile + 队列/用量），默认关闭手动启动，端口 11435；Ollama 后端 |
| SimpleMCPDesktopPilot | `components/SimpleMCPDesktopPilot` | 随本仓库分发 | Desktop Pilot 独立插件（contractVersion 1），默认关闭；Windows 截图/输入 + SimpleInfer 规划，默认 dry-run，drive 有租约/顶层占用提示/Esc 停止 |
| AIGenAnimPrj | 外部独立仓库 | https://github.com/redcool/AIGenAnimPrj.git | 自动绑定、UniMate 文本→动作、动作库接入、Motion2MixamoRig 视频动补；按独立工具使用，测试入口见其 README / docs/快速上手.md / docs/动补操作手册.md；非 hub 内置 adapter |
| unreal5 | 本仓库 `unreal5/` | 随本仓库分发，无独立远程 | Unreal C++ 插件源码（MCPUnrealBridge）+ Python + 同步脚本 |
| Blender MCP | 外部依赖 | 上游 `blender-mcp`（uvx 安装） | `blender-mcp` 进程 + Blender Add-on，非本仓库组件 |

首次获取（在 SimpleMcpServer 的**父目录**执行；目录名与仓库名一致）：

```powershell
git clone https://github.com/redcool/SimpleMCPBridge_Unity
git clone https://github.com/redcool/SimpleMCPBridge_Godot.git
git clone https://github.com/redcool/SimpleAIBrain.git
# 可选：动作生成/自动绑定/视频动补（独立工具，非 hub 内置）
git clone https://github.com/redcool/AIGenAnimPrj.git
```

- 版本实测：Blender 5.2 LTS；Unity 2022.3.62f2；Godot 4.7 stable mono；blender-mcp@1.9.1。
- 端口：Server 45678；Blender Add-on 默认 9876，第二实例通常 9877。
- 引擎安装目录、游戏工程目录属本机环境，不写默认值；需要时向用户确认。
- 凭据不入库：`.brain.json` 需在各工作区自行 `enroll` 生成；`config.json` 由 `config.json.template` 复制后填本机值。

## 构建、测试、入口

```powershell
npm run build
npm test
npm start
```

`npm test` = TypeScript build + `node --test tests/*.test.cjs`。

- 推荐 MCP：GET/POST `/mcp-stream`
- 兼容 SSE：GET `/sse` + POST `/mcp?sessionId=...`
- 测试/脚本：POST `/rpc`
- 健康检查：GET `/health`
- Bridge：WebSocket `ws://<ip>:45678/`

## 配置与安全规则

- `config.json` 含本机配置/密钥，默认 gitignored；未经用户明确要求不修改、不提交、不输出密钥。
- `config.json.template` 必须同步新增配置字段。
- `allowedIps` 控制 Bridge 和 HTTP 访问；`authToken` 控制可选 Bearer 认证。
- `evalEnabled` 同时控制 `editor.eval`、外部 `*.execute_*`、Blender 模板和高级工具：工具列表隐藏 + 执行时拒绝。
- `allowedTools` 限制暴露工具；`limits` 限制 body、上传、AI prompt/context/concurrency 和工具参数。
- 外部 adapter 由 `src/mcpAdapter.ts` 管理生命周期、工具枚举、调用、自动重连和 health。

## 代码入口

| 文件 | 职责 |
|---|---|
| `src/server.ts` | HTTP/WebSocket/MCP/RPC 传输、入口路由、健康检查、启动与退出 |
| `src/toolDispatch.ts` | 统一工具分发：MCP 与 /rpc 共用；集中执行 allowedTools、evalEnabled 门控和工具路由 |
| `src/version.ts` | 版本单一来源：从 package.json 读取 server 名称和版本 |
| `src/index.ts` | 薄引导入口，调用 `server.main()` |
| `src/tools.ts` | 合并 Bridge、Adapter、Server、`src/blender/`、内置 AssetVault 与 DesktopPilot 插件工具 |
| `components/` | 随仓库分发的独立组件：`SimpleMCPBridge_Houdini`（21 工具）、`SimpleInfer`（11435 推理 sidecar）、`SimpleMCPDesktopPilot`（默认关闭插件） |
| `src/assetvault/` | 收编自 `FTCommonTools/asset-vault-mcp` 的通用框架（AssetVaultIndexer/ManifestHelpers/QueryEngine/GlbQuickAuditor/McpServer）+ `host.ts`；仅公共代码，无私有资产/索引；`assetRoots`/`FT_SHARED_ASSETS_ROOT` 动态扫描；内置 `assetvault.*` 8 工具 |
| `src/llm.ts` | LLM 请求转发、渠道链与回退 |
| `src/websearch.ts` | `web.search` 多 provider 搜索 |
| `src/pluginHost.ts` | ai-brain 插件宿主（相对路径解析、优雅降级） |
| `src/desktopPilotHost.ts` | Desktop Pilot 独立插件宿主：默认关闭；`enabled:true`+`path` 才加载，失败优雅降级 |
| `src/resources.ts` | MCP resources 文档白名单与读取（`simplemcp://docs/*`） |
| `docs/agent-workflows.md` | Agent 工作流入口（同时作为 MCP resource 暴露） |
| `src/ab.ts` | AssetBundle 上传/下载中转 |
| `src/crypto.ts` | Bridge 载荷加密 |
| `src/logger.ts` | 日志输出 |
| `src/mcpAdapter.ts` | 外部 MCP 子进程、调用、重连、health |
| `src/blender/blenderAdapter.ts` | Blender 代码执行的 adapter 选择、多实例路由和结果文本封装 |
| `src/blender/blenderActionCompat.ts` | Blender 旧式与 layered Action 曲线读取兼容 helper |
| `src/blender/blenderTemplateTools.ts` | 基础 Blender 模板 bpy 工具 |
| `src/blender/blenderAdvancedTools.ts` | IK、权重、PBR、动画、可靠性工具 |
| `src/blender/blenderExportValidation.ts` | Blender 导出 manifest 与比对 |
| `src/blender/blenderAnimWalkSetup.ts` | 非破坏性 Robot_Walk 设置 |
| `src/config.ts` | 配置、认证、IP、limits |
| `src/bridgeState.ts` | Bridge 状态、路由、pending 请求 |
| `src/unreal/` | Unreal MCP 路由、只读能力、资产/job、Level/Actor/材质/动画、pipeline、fracture 方案 C 工具 |
| `tests/regression.test.cjs` | Server 安全和协议回归测试（含 authToken） |
| `tests/tool_dispatch.test.cjs` | 分发层单元回归（allowedTools、evalEnabled、版本来源） |
| `tests/server_integration.test.cjs` | 子进程 hub + 假 adapter + 假 bridge 的 HTTP 集成回归（MCP 与 /rpc 一致性） |
| `tests/llm_chunk.test.cjs` | LLM 响应分块 UTF-8 解码回归 |
| `tests/llm_fallback.test.cjs` | LLM 渠道回退链回归 |
| `tests/m01_brain_host.test.cjs` | ai-brain 插件加载与降级回归 |
| `tests/unreal_adapter.test.cjs` | Unreal 适配器路由与门控静态回归 |
| `tests/blender_pipeline.test.cjs` | Blender 工具源码静态测试 |
| `tests/blender_adapter.test.cjs` | Blender adapter 路由和 schema 静态回归 |
| `tests/blender_adapter_behavior.test.cjs` | Blender adapter 选择和 MCP/RPC 结果行为回归 |
| `tests/blender_action_compat.test.cjs` | Blender 5.2 隔离 Action/manifest 集成验证 |
| `tests/assetvault.test.cjs` | AssetVault 内置模块回归（合成夹具，无私有资产） |
| `tests/ftengine_adapter.test.cjs` | FTEngine adapter 15 工具 + health 集成回归（临时端口 hub） |
| `tests/desktop_pilot.test.cjs` | DesktopPilot 默认关闭/显式启用/dry-run 集成回归 |
| `docs/desktop-pilot.md` / `docs/desktop-pilot-token-estimate.md` | DesktopPilot 设计/安全/Token 估算 |
| `docs/inference-gateway.md` | SimpleInfer 共享本地推理网关设计（profile/模型/客户端） |
| `docs/unity-fast-play.md` | Unity 双速操控规范（本地 game.skill 高频 + 云端低频 + fast 模型） |
| `docs/blender-mcp-template-tools.md` | Blender 工具说明 |
| `session_memory.md` | 历史决策、坑和会话恢复信息 |
| `docs/README.md` | 当前文档索引与历史/当前边界 |
| `../AIGenAnimPrj`（外部） | 动作生成/自动绑定/视频动补独立工具仓库：https://github.com/redcool/AIGenAnimPrj.git；非 hub 内置，按 README/docs 快速上手测试 |
| `docs/architecture.md` | 运行时架构与目录约定 |
| `docs/configuration.md` | 配置、安全与限制 |
| `docs/integrations.md` | Unity/Godot/Blender 接入边界 |
| `docs/development.md` | 构建、测试与已知限制 |
| `docsRules/Agent工作纪律.md` | 工作纪律：版本号与 z 升版判定、.trash/tmp、写作与沟通纪律 |
| `docsRules/Agent代码工程纪律.md` | 代码工程纪律：架构/KISS、先读后写、最小修改、测试铁律、安全红线、交付格式 |

## 目录分层
## 记忆系统使用(由 enroll.mjs 生成,0.0.16.13)
> 开始任务前:读本目录 `.brain.json` 取 token → 调用 hub(默认 127.0.0.1:45678,以部署实际为准)的 `memory.context`,**token 作为工具参数 `_brainToken` 传入**(不是 HTTP Bearer 头)。可先 `memory.whoami` 验证身份。不带 token = 访客,只看 studio 作用域,0 命中不代表没记忆。
> 会话结束(或用户说"存储记忆"):调 `memory.submit_session`,`session_id`=当前会话 id,`kind`="digest",`content`=本会话关键决定与新知识(400-1200 字,带出处,不含密钥)。
> 用户口令全表(存储记忆/获取记忆/查找记忆/记忆体检/登记记忆):<SimpleAIBrain>/docs/用户指令.md(部署约定:SimpleAIBrain 与 SimpleMcpServer 为同根兄弟目录;或设环境变量 SIMPLEAIBRAIN_HOME 指向 SimpleAIBrain 仓库)。
> 不要直接读记忆库数据文件当记忆来源——只有走工具才有正确的可见性与脱敏。
> 记忆之门 = hub(SimpleMcpServer,127.0.0.1:45678)。调用 memory.* 报 ECONNREFUSED/fetch failed = 门没开:向用户报告,由用户在**可见 cmd 窗口**启动 hub(启动与核对方法见 <SimpleAIBrain>/docs/用户指令.md(部署约定:SimpleAIBrain 与 SimpleMcpServer 为同根兄弟目录;或设环境变量 SIMPLEAIBRAIN_HOME 指向 SimpleAIBrain 仓库)「记忆之门」节);agent 不应私自后台拉起 hub。
