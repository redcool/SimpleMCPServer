# Desktop Pilot 电脑控制插件（设计约定）

> 状态：MVP 已落地于 hub 子目录组件 `components/SimpleMCPDesktopPilot`（`contractVersion: 1`，默认关闭）；hub 通过 `src/desktopPilotHost.ts` 按 `config.desktopPilot.enabled:true` + `path` 加载。  
> 目标：给 SimpleMcpServer 提供可选的电脑控制能力（屏幕观察 + 鼠标键盘执行 + 本地/云端模型规划）；Unity 游戏仍由 Unity Bridge 负责。

## 1. 架构原则

- **独立插件/组件**：放在 hub 仓库 `components/SimpleMCPDesktopPilot` 子目录（独立插件、独立运行生命周期，可独立启停），不把屏幕捕获、输入注入、模型调用和平台代码塞进 hub 核心。
- **默认关闭**：类似 `aiBrain.path` 插件模式，hub 仅当本机配置显式启用并给出路径时加载；默认 `enabled:false` 或根本不配置 → 0 加载、0 工具、0 副作用。
- **优雅降级**：插件缺失、路径错误、模型不可用、无权限时只记警告，hub 正常启动；工具不列出。
- **插件拥有运行时**：高频截图/变化检测、输入执行、命令语法、本地模型客户端、任务状态、停止开关都在插件内；hub 只负责路由、认证、profile/gateway、审计与结果预算。
- **工具前缀**：`desktop.*`（待定，可配置 `toolsPrefix`），独立 profile（`desktop: ['server.*','bridge.*','desktop.*']`），默认 gateway 仍只 6 工具。

## 2. 已提供的工具（MVP，Windows）

- `desktop.status`：插件状态、当前模式、模型/后端、是否可截图/可输入；
- `desktop.observe`：捕获屏幕/窗口（默认缩放、变化检测、可选返回图片路径）；
- `desktop.act`：执行受控命令（`click`/`move`/`type`/`press`/`scroll`/`wait` 等）；
- `desktop.task.run`：启动一个观察→规划→执行循环任务；
- `desktop.task.status`：查询任务进度/最近动作/错误；
- `desktop.set_mode`：`dry-run` / `background` / `guide` / `drive`；
- `desktop.stop`：立即停止任务并释放输入（Esc 连按/紧急停止）；
- 后续可选：`desktop.point`、`desktop.task.cancel`、语音 STT 工具等。

## 3. 安全边界

- 默认 **dry-run**：只输出计划，不发送真实鼠标键盘事件；
- 真实执行需显式切到 `drive` 并确认；
- 发送、删除、支付、凭据/密码输入必须二次确认；不自动填写密码；
- 紧急停止：本地热键（Esc 连按）+ `desktop.stop`；释放全部按键/鼠标状态；
- 本地模型优先；云端模型需显式开启，发送前提示会外发屏幕/音频；
- 任务预算：`maxSteps`、`maxCloudCalls`、`maxTokens`、超时；无自动重试付费请求。

## 4. 本地模型路线（Ollama）

- Ollama 可执行文件与模型目录放在 `<AI_ROOT>\Ollama`（本机 `H:\AI\Ollama`），`OLLAMA_MODELS` 指向该目录下的 `models`；
- 插件通过 Ollama/OpenAI-compatible API 调用本地视觉模型（如 qwen2.5vl/qwen3-vl/gemma3 等）；
- 云端模型仅作为可选 provider：`openai-compatible` / OpenAI / Anthropic / Gemini 等，遵循同一 provider 抽象；
- 截图先缩放（默认 768×432/1024×576）、变化门控、单步最多 1 张，控制本地上下文和云端 token。

## 5. 与现有组件的关系

- **SimpleMcpServer hub**：插件宿主、工具暴露、profile、auth/IP、`server.status`；
- **SimpleMCPBridge_Unity**：游戏内控制首选（内存状态、虚拟输入、帧级 `game.loop`/`game.skill`）；Desktop Pilot 用于无 Bridge 的桌面/窗口应用；
- **SimpleAIBrain**：桌面任务历史/技能/偏好的记忆可复用 `memory.*`；
- **SimpleMCPBridge_Houdini / FTEngine / AssetVault / UIForge / GameFeelings**：继续通过现有 adapter/内置模块接入，互不影响。

## 5.1 本机启用方式（默认关闭）

```json
"desktopPilot": {
  "enabled": true,
  "path": "components/SimpleMCPDesktopPilot",
  "gatewayUrl": "http://127.0.0.1:11435",
  "visionProfile": "vision",
  "maxSteps": 5,
  "maxTokens": 800
}
```

未写或 `enabled:false` 时 hub 不加载插件、不产生 `desktop.*` 工具；启用后需重启 hub（工具在 `desktop` / `full` profile 可见，默认 gateway 仍 6 工具）。

## 6. 分阶段

1. **MVP**：独立插件骨架 + hub 插件加载（默认关）+ 截图/变化检测 + 鼠标键盘（Windows）+ 本地 Ollama 视觉规划 + 命令语法 + dry-run/background/drive + stop + 预算/日志；
2. **增强**：UIA/窗口文本、guide 模式、本地快决策、重试与任务回放、本地语音 STT；
3. **扩展**：跨平台、Live/实时语音（可选）、任务技能与记忆。

Token 估算详见 [desktop-pilot-token-estimate.md](desktop-pilot-token-estimate.md)。
