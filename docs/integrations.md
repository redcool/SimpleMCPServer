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

## UIForge MCP（游戏 UI 本地设计/制作，MIT 开源）

- 项目：https://github.com/TENETTE/uiforge-mcp （PyPI `uiforge-mcp` 0.17.0，MIT；内置字体为 SIL OFL-1.1）；100% 本地运行、无云调用；需要 Python 3.10+ 与 `uv`/`uvx`。
- 定位：免费开源的本地 UI 设计工作室 + MCP，适合 HUD、按钮、进度条、槽位、面板、9-slice、PBR 材质、主题/状态/动画；可导出 Unity 6（UI Toolkit/uGUI C#）、Unreal Engine 5.5–5.8（UMG Python）、Godot 4、Roblox，以及 Web/桌面/素材。
- 已接入 hub：本地 `config.json` 的 `mcpServers` 增加 `uiforge`：`D:/Program Files/Python311/Scripts/uvx.exe`，参数 `["uiforge-mcp","mcp","--toolset","game"]`，环境 `UIFORGE_MCP_GPU=cpu`（纯 CPU，无需 GPU 额外依赖），`toolsPrefix: "uiforge"`；重启 hub 后工具以 `uiforge.*` 注册。
- 工具数量：game toolset 实测约 92 个，schema 约 15.5 万字符 ≈ 3.9 万 tokens；**默认 gateway 不会列出 `uiforge.*`**，请用 `tools.catalog({prefix:"uiforge"})` 筛选 + `tools.call` 按需调用；`?profile=uiforge` 可直接看但 token 占用大，不建议作为默认。
- 常用入口：`uiforge.create_canvas` / `list_canvases`、`add_button` / `add_progress_bar` / `add_gauge` / `add_slot` / `add_stat_card`、`add_grid` / `add_stack` / `add_split`、`set_theme`、`export_screen` / `export_project`、`export_png` / `export_svg`、`preview`、`qa_screen`、`export_pbr_maps`；完整列表以 `tools.catalog` 为准。
- 也支持人工 Studio：`uvx --from uiforge-mcp uiforge` 或 `uiforge-mcp combined`（与 MCP 共享同一 `.uiforge/` workspace）。
- 说明：UIForge 是“本地生成/制作工具”，不是 GamRef 那种已上线游戏截图参考库；按用户要求只采用免费开源工具，已排除付费 GamRef 及托管式 GameFeelings，也未采用需要商业/外部依赖的 PhotoCraft 等工具。若需要参考素材，可另配 CC0 资源包（如 Kenney UI Pack）。
## GameFeelings MCP（游戏 UI/玩法片段参考，免费托管服务）

- 产品：https://www.gamefeelings.net （GitHub `prestonattebery/gamefeelings`；连接器/插件仓库 LICENSE 为 MIT，但截图库与托管服务不是开源代码）。
- 远程 MCP：`https://gamefeelings.web.app/mcp`（Streamable HTTP）；未登录返回 `401`，OAuth 2.1 元数据正常；README 说明 **MCP 属于免费计划，额度每 5 小时重置**。
- 认证：OAuth 浏览器登录，或无 OAuth 客户端用个人 token：`Authorization: Bearer gfk_…`（在 https://www.gamefeelings.net/settings 或 `/connect` 生成）。
- 工具：`search_clips`、`get_clip`、`get_implementation_brief`、`list_games`、`list_saved_clips`、`list_collections`、`get_collection`、`list_notes`、`add_note`、`save_clip`、`list_skills`、`get_skill`、`list_assets`、`deploy_web_game` 等。
- 定位：真实游戏 UI / 玩法片段参考（截图帧、笔记、实现参考包），与本地生成工具 UIForge 互补；不是 GamRef 那种结构化 Spec 库，也不是开源软件。
- 本机接入：`config.json` 的 `mcpServers` 已加入 `gamefeelings` 条目，使用 hub 原生 Streamable HTTP adapter + `headers`（不需要 `mcp-remote`）；当前 `enabled:false`，因为 token 尚未填写：

```json
{
  "name": "gamefeelings",
  "transport": "streamable-http",
  "url": "https://gamefeelings.web.app/mcp",
  "headers": { "Authorization": "Bearer gfk_REPLACE_WITH_PERSONAL_TOKEN" },
  "toolsPrefix": "gamefeelings",
  "enabled": false
}
```

  启用步骤：注册/登录免费账号 → 在 Settings/Connect 生成个人 token → 把本机 `config.json` 中 `gamefeelings.headers.Authorization` 的占位符替换为真实 token（token 不要提交/发聊天）→ 把 `enabled` 改为 `true` → 重启 hub。之后用 `tools.catalog({prefix:"gamefeelings"})` + `tools.call` 或 `?profile=gamefeelings`。
- hub 默认 `gateway` 不列出 `gamefeelings.*`；新增内置 profile `gamefeelings: ['server.*','bridge.*','gamefeelings.*']`。图片结果（`get_clip` 等）会保存到 `mcp-media/` 并返回路径。
- 当前未验证：无账号 token，仅验证端点 401/OAuth 元数据和 hub 配置；完成 token 后先测 `list_games`、`search_clips`。
## FTEngine MCP（外部 stdio adapter，`ftengine.*`）

- 源码/手册位于工作室工作区（`../openGamePrj/FTEngine/mcp/cli.mjs` 与 `SimpleFileBrain/EngineDev/FTEngine_MCP接入与使用手册.md`），不属于本仓库；零第三方依赖、兼容 NDJSON 与 `Content-Length` 双帧。
- 15 个实时工具（`--strip-prefix` 后由 hub 加 `ftengine.`）：`health`、`console.logs`、`console.exec`、`scene.tree`、`object.inspect`、`object.transform`、`object.set_visibility`、`camera.get`、`camera.set_pose`、`camera.focus_object`、`lighting.get`、`lighting.set_env`、`perf.snapshot`、`screenshot.capture`、`playmode.toggle`。
- 浏览器端桥接默认 `127.0.0.1:45710`（仅 localhost），浏览器游戏/Demo 通过 `?ftmcp=1` 激活；未连接浏览器时 `ftengine.health` 仍诚实返回 `ok:true, connected:false`。
- 本机 `config.json` 已加入标准 adapter 条目（路径按 `<WORKSPACE_ROOT>` 替换，勿入仓）：
```json
{
  "name": "ftengine",
  "command": "node",
  "args": ["H:/aiworks/openGamePrj/FTEngine/mcp/cli.mjs", "--port", "45710", "--strip-prefix"],
  "env": {
    "FTENGINE_MCP_BRIDGE_PORT": "45710",
    "FTENGINE_MCP_SCREENSHOT_DIR": "H:/aiworks/openGamePrj/FTEngine/tmp/mcp-screenshots"
  },
  "toolsPrefix": "ftengine",
  "enabled": true
}
```
- 内置 profile：`ftengine: ['server.*','bridge.*','ftengine.*']`。健康检查/回归测试见 `tests/ftengine_adapter.test.cjs`（使用临时端口 hub，不触碰 45678；CLI 缺失时跳过）。
- 当前运行中的 45678 hub 在改动期间未强停；重启后才会加载该 adapter。

## AssetVault（内置模块，`assetvault.*`）

- **收编方式评估结论：内置模块**。AssetVault 是零第三方依赖的纯 Node 通用框架，无外部引擎进程；内置后可直接读取 hub 的 `assetRoots` 配置、动态扫描索引、复用 profile/gateway/结果预算，并避免额外 stdio 子进程和安装路径问题。
- 已迁入 `src/assetvault/` 的**仅通用框架代码**（`AssetVaultIndexer.js`、`AssetVaultManifestHelpers.js`、`AssetVaultQueryEngine.js`、`GlbQuickAuditor.js`、`AssetVaultMcpServer.js`，加 hub 适配 `host.ts`）；**不包含任何私有资产文件、`SharedAssets` 目录或预生成索引**。
- 本地资产根：`config.json` 的 `assetRoots`（字符串或数组，取第一个非空项）优先，其次环境变量 `FT_SHARED_ASSETS_ROOT`；本机配置指向 `H:/aiworks/openGamePrj/SharedAssets`（本地 ignored 配置，不入仓）。未配置时 `assetvault.*` 工具不列出，调用会明确提示未配置。
- 启动时动态扫描（非阻塞预热）；索引结果只返回相对路径，不泄露宿主盘符；`audit_glb` 仅允许资产根内 `.glb`，并拦截 `..`/绝对路径/盘符/UNC/空字符等穿越。
- 8 个内置工具：`assetvault.stats`、`assetvault.list_packs`、`assetvault.search`、`assetvault.get_bounds`、`assetvault.list_ui_sprites`、`assetvault.get_preview`、`assetvault.audit_glb`、`assetvault.reload_index`；内置 profile：`assetvault: ['server.*','bridge.*','assetvault.*']`。
- 单测 `tests/assetvault.test.cjs` 使用临时合成资产夹具（不入仓私有数据），覆盖动态扫描、8 工具路由、GLB 审计、穿越拦截、未配置隐藏/拒绝。本机实测真实资产根：432 资产、392 GLB、120 UI 精灵、28 包、207 预览、0 warnings；`reload_index` 正常。

## 免费 UI 参考与音频预留

- **UIForge**（MIT，本地开源）已接入：`uiforge.*` 92 工具；默认 gateway 按需 `tools.catalog`/`tools.call`，profile `uiforge` 可选。适合生成/制作游戏 UI 并导出 Unity/Unreal/Godot。
- **GameFeelings MCP**（免费托管层，仓库连接器 MIT、托管库/后端非开源）：`gamefeelings.*` 已配置为 `streamable-http` + 个人 token `Bearer gfk_…`（当前 `enabled:false`，等用户填 token）；适合真实游戏 UI/玩法片段参考，工具 `search_clips`/`get_clip`/`get_implementation_brief` 等。
- **不接入付费 GamRef Pro**；也没有找到免费开源的“10 万+ 已上线游戏 UI 截图库”等价物；免费参考可额外使用 CC0 素材包（如 Kenney UI Pack）。
- **音频/音乐（预留）**：YuE2 Studio 暂无官方 MCP，后续按 SoundGenPrj 的简化 CLI 信息再定协议；当前不猜测。扩展位：未来以标准 adapter（如 `mcpServers` 的 `toolsPrefix: "audio"` / `yue2`）接入，并在 `toolProfiles` 增加对应 profile；AssetVault 已内置 `audio`、`anim-library` 空槽位状态探测，目录为空时只返回 `reserved-empty`，无需改代码。
## AIGenAnimPrj（动作生成/自动绑定/视频动补，独立工具仓库）

- 仓库：<https://github.com/redcool/AIGenAnimPrj.git>（独立仓库，不属于本仓库内嵌代码，当前也**不是** hub 内置 MCP adapter）。
- 作用：面向自动绑定、文本→动作生成、动作库接入和视频动补/动作生成测试：
  - **UniMate 产线**：文本 prompt + 已绑定角色 → 可循环动作；无骨骼网格可先自动绑定（人形 Mixamo 22 骨、四足 18 骨），再体检/精简/采样/循环化/导出 Unity FBX；
  - **动作库接入**：Mixamo 等现成 FBX 片段纳入同一动作索引；
  - **Motion2MixamoRig 动补**：真人视频/照片 → Mixamo 骨架动画（含手指），输出 65 骨 Unity FBX；
  - 产物统一索引在 `outputs/actions/`（模型权重、outputs、dataset 不入库）。
- 快速测试入口：
  - 仓库 `README.md`（UniMate 快速开始 A、动补快速开始 B）；
  - `docs/快速上手.md`、`docs/动补操作手册.md`、`docs/动作能力清单.md`；
  - 自动绑定/动补细节见其 `AGENTS.md`（§5、§11）与 `pipelines/`、`Motion2MixamoRig/`。
- 运行前提：按该仓库 `config.example.env` 配置 UniMate/解释器路径，下载权重（约 2 GB，`models/` 不入库），Blender 5.2 等依赖；Windows 下 UniMate 脚本通过 WSL 调用，动补使用独立 venv。首次使用先按仓库 README 做环境自检，不要直接复制私有资产或权重进 hub 仓库。
- 与 hub 的关系：用户可在独立环境中测试动作生成/自动绑定/动补；需要和游戏集成时，产物动作 FBX/GLB 经 Unity/游戏工程或 AssetVault/手动导入使用；后续如需暴露为 MCP 工具，再按标准 adapter 形式单独封装，不把整套模型/权重塞进 hub。

## SimpleAIBrain（记忆系统）

位置：`../SimpleAIBrain`（与 hub 同级，非本仓库代码）。hub 经 `src/pluginHost.ts` 动态加载 `<aiBrain.path>/dist/index.js`，对外提供 `memory.*` 工具（save/search/context/submit_session/stats/whoami/edit）。

- 身份与凭据：工作区登记后生成 `.brain.json`（studio / member / agent_label / token）。调用 `memory.*` 时把 token 作为**工具参数 `_brainToken`** 传入，不是 HTTP Bearer 头。
- 加载失败 = 优雅降级：路径缺失、构建产物不存在或契约不符只记一条警告，hub 照常启动、只是没有 `memory.*`。配置见 [配置与安全](configuration.md)「aiBrain 插件」。
- 记忆归属按身份隔离：`agent` 作用域只有同一身份可见，跨工作区内容不要共用身份存。
- 凭据与数据已在 `.gitignore` 排除：`.brain.json`、`data/`、`member-credential.json`。


