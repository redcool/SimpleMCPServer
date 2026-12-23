# Unity 双速操控（本地技能反应层 + 低频云端规划）

## 原则

- **云端 Agent（低频）**：只看 `game.loop.digest` / `game.get_state` 摘要，决定目标、编写/更新技能 JSON、处理异常。
- **Unity Bridge（高频，帧级）**：`game.skill.*` 在桥侧帧循环执行 `waitFor / click(text|button) / wait / setInput / if / loop`，不经过云端往返；结束自动释放输入。
- **本地模型（按需）**：`SimpleInfer` 的 `fast`（qwen2.5:1.5b，预热后 27–71ms）用于非确定性快速判断；`vision`（qwen2.5vl:3b，约 0.8–1s）用于屏幕/UI 兜底；`vision-hq`/`planner`（qwen3-vl:8b）只在复杂情况升级。云端模型不要用于逐点击循环。

## 云端调用模式（推荐）

1. 一次 `game.skill.run` 下发完整技能（或先 `game.skill.save` 到 `AgentStrategies/` 复用）；
2. 每隔一段时间才 `game.skill.status` / `game.loop.digest` 查看一次；
3. 技能完成后检查结果；异常再修改技能；不要逐个 `input.click_screen` 由云端驱动。

示例（dc 登录；已存在于项目 `AgentStrategies/dc_enter_game.json`）：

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

技能步骤/条件语法见 [frame-pilot.md](frame-pilot.md) 4.2 节。公共 UI 流程（登录、对话跳过、任务领取）应优先沉淀为本地技能；新玩法/异常由云端临时编写 inline definition。

## 本地快模型接入

- Unity 侧 `SimpleInferClient.cs`（`../SimpleMCPBridge_Unity/Runtime/Infer/`）已提供文本 `ChatAsync` 与 `HealthJsonAsync`，默认 profile 改为 `fast` 可走本地低延迟；
- 需要视觉判断时才调用 `vision` / `vision-hq`；优先本地技能与规则，模型只做“下一步选哪个技能/是否完成”的快速判断。

## 说明

本轮桌面/Quick 控制验证时 Unity 工程未连接（`bridge.list` 为空），因此本次只完成 SimpleInfer + DesktopPilot 的实时端到端验证；Unity 技能实测待 dc 工程打开后执行（见上方调用模式）。
