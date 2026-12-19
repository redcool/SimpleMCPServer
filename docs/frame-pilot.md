# Unity 帧级游玩架构（Frame Pilot）与 Skydive 对比

> 目标：让 agent 从“每秒一步的 MCP 问答”变成接近人类的连续游玩。
> 每帧直接读内存、执行小步逻辑、更新虚拟键鼠/手柄；LLM 只在需要时做高层决策。

## 1. 为什么现有 MCP 调用不够快

当前链路是请求/响应：

```
agent (LLM) → hub /rpc|MCP → WebSocket → Unity 主线程执行工具 → 返回 → agent
```

- 一次 MCP 调用 + JSON 解析 + WS 往返约 5–50ms（本机）；
- 一次 LLM 推理通常 0.5–5 秒；
- `game.get_state` 每次全量扫 UI/场景，一次就要毫秒到几十毫秒，不能每帧调用；
- 所以“每帧调一次 LLM + 工具”在物理上达不到 60fps。Skydive 用的是持续流式观察 + 低延迟专用模型，不是普通 MCP 轮询。

要达到人类级顺畅，必须拆两层：

```
┌────────────── Unity 进程（60fps，主线程） ──────────────┐
│ game.loop Tick（每帧）：                                 │
│   1) 应用虚拟硬件输入（keys/mouse/axes）                  │
│   2) 读取配置信号 + 输入 + 时间/玩家 → 紧凑帧快照          │
│   3) 写入环形缓冲（game.loop.frames）                     │
└────────────────────────────┬────────────────────────────┘
                             │ WebSocket（已有桥通道）
                  ┌──────────┴──────────┐
                  │ 反应层（10–60Hz）    │  ← 规则/状态机/小模型/agent 写好的控制脚本
                  │ 读帧 → 决策 → 写输入 │
                  └──────────┬──────────┘
                             │ 事件/不确定情况
                  ┌──────────┴──────────┐
                  │ 思考层（LLM，低频）  │  ← MCP 工具：目标、技能、地图、异常处理
                  └─────────────────────┘
```

## 2. 第一阶段：Unity 桥的帧循环与虚拟硬件

已加入桥源码 `SimpleMCPBridge_Unity/Runtime/Handlers/Game/FrameLoopHandler.cs`（工具名见下）：

| 工具 | 作用 |
|---|---|
| `game.loop.start` | 启动每帧采集：`intervalFrames`(1–60)、`bufferSize`(30–1800)、`signals [{id,path,component,property}]`、`includeInput`、`playerPath`。清空缓冲并开始记录 |
| `game.loop.stop` | 停止采集并释放所有虚拟按键/鼠标按键/轴 |
| `game.loop.status` | running、缓冲数、seq、采集次数、丢弃数、tick 耗时、信号错误、当前硬件状态 |
| `game.loop.frames` | 读缓冲：`since`（seq > since）或省略取最新；`limit` 默认 60（最大 600） |
| `game.loop.latest` | 只取最新一帧 |
| `game.hardware.set` | 设置下一帧生效的虚拟硬件状态：`keys`（当前按住的键，替换）、`mouse{x,y,delta,scroll,buttons}`、`axes`、`releaseAll` |
| `game.hardware.state` | 当前虚拟硬件状态 |
| `game.loop.digest` | 压缩认知地图：事件（信号阈值/场景/UI 变化）、UI 文本与可交互元素、信号 min/max/avg/trend |

每帧快照（紧凑 JSON，无全量 UI 扫描）：

```json
{
  "seq": 123, "frame": 456, "time": 12.3, "unscaledTime": 14.0,
  "deltaTime": 0.016, "timeScale": 1, "screen": [1080, 1920],
  "input": {"keys": ["w"], "mouse": {"x": 0.52, "y": 0.44, "buttons": []}, "axes": {"Horizontal": 1}},
  "signals": {"hp": "100", "bossHp": "82"},
  "signalErrors": {"hp": "Object 'Player' not found"}
}
```

要点：

- **keys / mouse buttons / axes** 是持续状态：设一次会一直保持，直到再次修改或 `releaseAll`；
- **mouse delta / scroll** 是一次性量：在下一帧被消费并清零（适合镜头/瞄准）；
- 硬件输入通过 `UnityEngine.InputSystem` 物理设备状态事件排队（需要项目装 Input System；`click_screen` / `ui.*` 仍走 EventSystem）；
- 信号按 `path + component + property` 缓存反射读取；信号路径不存在会在 `signalErrors` 中体现；
- 默认 `verboseLog=false`：桥不再为每条消息输出带堆栈的日志（之前 Play Mode 日志刷屏会拖慢主线程）。排查看 `bridge-config.json` 的 `verboseLog: true`。

## 3. 桥的稳定性修复（同批）

- WebSocket 接收循环改为真正的后台线程（`Task.Run` + `ConfigureAwait(false)`）：Unity 最小化/失焦/主线程繁忙时，server 的 ping 仍能自动 pong，不会 30 秒被 server 判死；
- BridgeId 持久化到 EditorPrefs/PlayerPrefs：Play↔Edit 重连后 `bridge.call target` 不再失效；
- 重连间隔 3s → 1.5s；
- 逐消息日志改为默认关闭。

## 4. 已实现（第二阶段）：桥侧认知地图 + 攻略/技能运行时

> 反应层、认知地图压缩、技能执行全部放在 **Unity bridge**；hub 只做通用控制面/转发，不跑 60Hz 循环，也不持有游戏逻辑。

### 4.1 认知地图 / 事件（`game.loop.digest`）

`game.loop.start` 新增可选参数：

- `uiIntervalFrames`（默认 10，0=关闭）：每 N 帧扫描一次 UI（uGUI/TMP + 有 NGUI 时含 NGUI），生成 UI 文本与可交互元素摘要；
- `events: [{ id, signal, op, value, cooldownMs }]`：信号阈值事件（边沿触发 + 冷却），例如血量 `<=30`。

新增 `game.loop.digest` 参数 `sinceEvent / eventLimit / includeUi / includeLatest`，返回：

- `events`：信号阈值、场景切换、UI 变化（`added`/`removed` 文本）的增量事件流；
- `ui`：当前场景、texts、interactive 元素（type/path/label/center/interactable）；
- `signals`：每个信号的当前值 + min/max/avg/trend/count；
- `latest`：最新紧凑帧（可选）。

LLM 每次只读 digest 的事件与摘要，需要细节时再读 `game.loop.frames` 的原始帧。

### 4.2 攻略/技能运行时（`game.skill.*`）

技能是**声明式 JSON 状态机**，由 LLM 通过 MCP 写入/修改，桥在帧循环中执行（不需要每帧 MCP 往返，也不需要重新编译 Unity）：

| 工具 | 说明 |
|---|---|
| `game.skill.save` | 保存到 Unity 工程根目录 `AgentStrategies/<name>.json`（与 `Assets/` 同级；Player 下为 `persistentDataPath/AgentStrategies/`） |
| `game.skill.list` / `get` / `delete` | 本地攻略列表/读取/删除 |
| `game.skill.run` | 按 `name` 或 inline `definition` 编译并启动；同时只跑一个 |
| `game.skill.stop` / `status` | 停止并释放虚拟输入；查看 state/currentStep/stepsExecuted/loopIterations/elapsedMs/error/logs |

支持步骤 `op`：`waitFor`、`assert`、`click`、`wait`、`setInput`、`if`/`else`、`loop`（`until`/`maxIterations`/`timeoutMs`）、`log`、`stop`。

条件支持：`text` / `textNotContains` / `button` / `scene` / `signal`+`op`+`value` / `all` / `any` / `not`。

示例（dc 实机保存于 `H:\Works\dc_trunk\dc\AgentStrategies\dc_enter_game.json`）：

```json
{
  "name": "dc_enter_game",
  "steps": [
    { "op": "waitFor", "text": "前往", "timeoutMs": 30000 },
    { "op": "click", "text": "前往", "timeoutMs": 8000 },
    { "op": "waitFor", "scene": "BaseBuild_Scene_Main", "timeoutMs": 60000 },
    { "op": "log", "message": "main city reached" }
  ]
}
```

技能运行在桥侧帧循环里；结束时/出错/停止时自动 `releaseAll` 虚拟输入。`HandlerUtils.ParseJsonObject` 修复了嵌套对象作为最后一个字段时被多裁掉 `}` 的解析问题；信号 `property` 支持点路径（如 `position.x`）。

### 4.3 Hub 瘦身：工具 profile（`toolProfiles`）

hub 不承载反应层；同时新增通用的 **工具 profile** 供 agent 裁剪上下文：

- `config.json` 的 `toolProfiles`：`{ "slim": ["bridge.list","server.status"], "unity": ["server.*","game.*","input.*","scene.*"] }`；
- 请求时用 `?profile=slim` 或请求头 `x-mcp-profile: slim`；规则同 `allowedTools`（精确名/前缀通配/`*`）；
- MCP 会话在创建时绑定 profile；`/rpc` 按每个请求选择；
- 未知 profile 返回空工具列表，调用被拒绝；未指定 profile 行为不变。

## 5. 实机验证（2026-12-17，dc 工程 Unity 2022.3.27f1）

第一批（帧循环/稳定性）：

- 桥同步到 `Assets/SimpleMCPBridge` 后编译通过，Edit Mode 117 工具、Play Mode 128 工具（含 7 个帧循环/硬件工具）；
- `game.loop.start` + `game.loop.frames` 在 Play Mode 约 1 秒内取得 100 帧（frame 70→169，time 0.46→0.93）；
- `game.hardware.set keys=["w"]` 后 `input.get_state` 读到 `keys:["w"]`，`releaseAll` 后清零；
- Play↔Edit 切换重连后 BridgeId 保持 `unity-dcdl-79d940b3…` 不变；
- 默认关闭详细日志后，Editor.log 不再出现逐消息堆栈刷屏。

第二批（digest + 技能运行时）：

- Edit Mode 工具数 125；`game.loop.start` 配置信号 `position.x` + 阈值事件后，`game.loop.digest` 返回事件（`signal rootNear <= 100 actual 0`）、UI 摘要和信号 min/max/avg/trend；
- 技能 `dc_smoke`（log/assert/setInput/wait/if/loop）在 dc 实机完成：`state=completed, stepsExecuted=6, loopIterations=2`，输入结束后自动释放；
- Play Mode 工具数 136；`game.loop.digest` 扫描到登录界面文本/可交互元素；
- 技能 `dc_enter_game` 在 Play Mode 实机点击“前往”→ 等待场景 `BaseBuild_Scene_Main` → 成功进入主城（已保存到 dc 的 `AgentStrategies/`）；
- 限制：当前 UI 扫描未发现 intro 的“跳過”按钮（NGUI/延迟出现），所以技能里等待“跳過”会超时；先保留已验证的登录→主城技能。

## 6. Hub 瘦身与边界

- 反应层/认知地图/技能执行全部在 Unity bridge；
- hub 新增 `toolProfiles`（`?profile=` / `x-mcp-profile`）裁剪工具上下文，减少 300+ 工具对 agent 的负担；
- 自动隐藏未连接引擎的专属工具：Blender curated 工具仅在 blender* adapter 连接时列出；Unreal 业务工具仅在 unreal* adapter 连接时列出（health/capabilities/project.info 保留诊断）；`exposeDisconnectedEngineTools=true` 恢复旧行为；
- 新增 `defaultToolProfile`：请求未显式带 profile 时使用默认 profile（推荐 `gateway` 或 `unity`），便于把 agent 默认上下文永久瘦身；为空保持完整列表；
- 新增合并网关工具 `tools.catalog` / `tools.call` 与内置 `gateway` profile：6 个工具即可发现并调用所有允许的工具（含 `server.reconnect`；`tools.catalog` 查名称/说明/schema，`tools.call` 传 `{name, arguments}`）；仍执行 `allowedTools` / `evalEnabled` / profile 门控。实测（dc 连接时）完整约 236 工具 ≈ 4.1 万 tokens；`gateway` 6 工具约 0.6k tokens，按需 catalog 再取 schema。`full` profile（`*`）可恢复完整列表；
- 新增 `server.reconnect` 工具与 `/reconnect` HTTP 端点：已连接时关闭活动 MCP 会话（客户端自动重连并刷新工具列表），未连接时安全无操作；`bridges=true` / `?bridges=1` 同时断开 bridge WebSocket（Unity 约 1.5s 自动重连）；
- 后续可继续瘦身：把 hub 里的 Blender/Unreal 专属工具定义逐步迁回各自 adapter/插件，hub 只保留通用路由/权限/资源/搜索/记忆；按需用 profile 给不同 agent 只暴露所需工具。

## 7. 已知限制

- 帧循环在 Editor 的 `EditorApplication.update`（或 Play Mode 的 `Update`）中执行，Unity 最小化/被遮挡时主线程更新可能降频（但连接不再被误杀）；
- 每帧采集只读已注册信号与基础输入/玩家状态；UI 扫描按 `uiIntervalFrames`（默认 10 帧）和技能刷新间隔（约 60–80ms）节流，不在每帧做全量 UI/场景扫描；需要更多数据时把属性加入 `signals`；
- Unity 进入/退出 Play Mode 默认会触发 Domain Reload（场景+域重载），连接断开重连仍是默认行为；可在 Project Settings → Editor → Enter Play Mode Options 关闭 Reload Domain 以避免（需确认游戏静态状态兼容性）；
- 硬件输入对完全自定义输入系统（绕过 Unity Input System）的游戏不保证生效，此时用 `input.click_screen` / `ui.*` / 3D 指针接口。
