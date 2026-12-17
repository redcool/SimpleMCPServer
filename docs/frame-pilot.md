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

## 4. 仍待完成（第二阶段）

1. **反应层运行时**：把逐帧控制器做成可复用模块（hub 内 Node 策略脚本，或 Unity 内 C# 技能脚本 / 外部 sidecar），让 agent 写一次策略即可 60Hz 运行；
2. **流式通道**：hub 增加面向控制器/外部模型的持续会话（订阅帧流、推送硬件状态），而不是每帧走 `/rpc`；
3. **游戏技能库**：把“找可点 UI、点按钮、等文本出现、沿路径点击/拖动、自动战斗”等做成通用技能，跨游戏复用；
4. **同步到 Unity 工程**：桥源码改动需要同步到 `Assets/SimpleMCPBridge_Unity`（或使用 UPM 引用）并重新编译，再在真实工程（dc / TestPower2022）验证 60fps 下延迟与稳定性；
5. **心智模型**：LLM 负责目标/规则/地图更新，反应层负责毫秒级动作；两者之间用事件（UI 出现、血量阈值、场景切换、未知局面）通信，避免每帧调用 LLM。

## 5. 首轮实机验证（2026-12-17，dc 工程 Unity 2022.3.27f1）

- 桥源码同步到 `Assets/SimpleMCPBridge` 后编译通过，Edit Mode 注册 117 个工具、Play Mode 128 个（含 7 个新工具）；
- `game.loop.start` + `game.loop.frames` 在 Play Mode 约 1 秒内取得 100 帧（frame 70→169，time 0.46→0.93）；
- `game.hardware.set keys=["w"]` 后 `input.get_state` 读到 `keys:["w"]`，`releaseAll` 后清零；
- Play↔Edit 切换重连后 BridgeId 保持 `unity-dcdl-79d940b3…` 不变（此前每次重连都换 GUID）；
- 默认关闭详细日志后，Editor.log 不再出现逐消息堆栈刷屏。

## 6. 已知限制

- 帧循环在 Editor 的 `EditorApplication.update`（或 Play Mode 的 `Update`）中执行，Unity 最小化/被遮挡时主线程更新可能降频（但连接不再被误杀）；
- 每帧采集只读已注册信号与基础输入/玩家状态，不做全量 UI/场景扫描；需要更多数据时把属性加入 `signals`；
- Unity 进入/退出 Play Mode 默认会触发 Domain Reload（场景+域重载），连接断开重连仍是默认行为；可在 Project Settings → Editor → Enter Play Mode Options 关闭 Reload Domain 以避免（需确认游戏静态状态兼容性）；
- 硬件输入对完全自定义输入系统（绕过 Unity Input System）的游戏不保证生效，此时用 `input.click_screen` / `ui.*` / 3D 指针接口。
