# 共享本地推理网关（Inference Gateway）设计约定

> 目标：把“本地模型快速推理”做成独立、可被 Unity Bridge、Desktop Pilot 及其他组件共用的服务层；而不是每个组件各自加载模型、各自实现 Ollama/云端调用。  
> 状态：MVP 已落地于 hub 仓库 `components/SimpleInfer` 子目录（独立 sidecar 运行）（`node server.mjs`，默认 `127.0.0.1:11435`，当前 Ollama `qwen3-vl:8b` 已实测）；Unity 薄客户端位于 `../SimpleMCPBridge_Unity/Runtime/Infer/SimpleInferClient.cs`（未运行 Unity 编译验证）；Desktop Pilot 已接入 `/v1/chat/completions` 视觉规划。

## 1. 结论

采用 **本地 sidecar 推理网关 + OpenAI 兼容协议 + 薄客户端 SDK**（Hexagonal / Ports & Adapters）：

```text
Unity Bridge ────┐
Desktop Pilot ───┼── HTTP/SSE (loopback + token) ──► SimpleInfer Gateway
Houdini/其他 ────┘                                      ├─ fast  (小文本/快决策)
                                                        ├─ vision(截图理解)
                                                        ├─ planner(复杂规划)
                                                        ├─ embed(本地向量)
                                                        └─ backends: Ollama / llama.cpp / vLLM / 云端(可选)
SimpleMcpServer Hub ── 控制面：profile/鉴权/健康/开关 ──► 网关管理接口（不进入热路径）
```

- **Hub 不承担推理热路径**：Hub 是控制面（认证、profile、gateway 瘦身、工具路由、日志）；推理请求由组件直连本机网关，避免把 hub 事件循环、引擎桥和模型排队耦合在一起。
- **统一服务**：模型只驻留一份显存，统一调度、排队、超时、取消、降级、日志与用量统计；Unity/Desktop 只做业务循环和提示策略。
- **默认关闭/按需启用**：网关和每个调用方都配置化启用；未启用时组件行为不受影响，Unity 帧级规则/技能可独立运行。

## 2. 为什么不让每个组件各调 Ollama

| 方案 | 问题 |
| --- | --- |
| 每个组件直接调 Ollama | 模型重复加载/显存竞争；Unity C#、Node、Python 各自维护协议；无法统一排队/优先级/超时；云端切换与预算各自实现 |
| Hub 内嵌推理 | hub 事件循环可能被长推理阻塞；hub 故障会同时拖垮所有引擎；与“hub 瘦身/控制面”定位冲突 |
| 每个组件加载本地库（in-process） | 语言/平台不通（Unity C# vs Node/Python）；每个进程占一份 VRAM；模型切换需重启引擎 |

## 3. 推荐模式

1. **Sidecar + Ports & Adapters**：OpenAI 兼容 HTTP 端口，后端适配器可替换；Ollama 只是 backend 之一。
2. **模型 Profile / Capability Router**：
   - `fast`：小文本模型/规则，低延迟、短输出；
   - `vision`：截图理解（本地视觉模型）；
   - `planner`：复杂任务规划（可更大模型或云端，显式开启）；
   - `embed`：本地向量/检索（可选）。
   - 组件调用 profile，不硬编码具体模型；网关按配置映射后端与 fallback 链。
3. **优先队列与并发租约**：交互式 Unity 请求优先于 Desktop Pilot 后台任务；每客户端限流；单 GPU 可设并发=1，长请求可取消。
4. **超时/取消/熔断/降级**：每次请求带 `deadlineMs` 与 `clientId`；网关超时/失败按 fallback；Unity 帧循环不得同步阻塞推理。
5. **缓存与预算**：图片哈希/提示缓存；`maxTokens`/`maxCalls`/每日预算；本地请求零 API 账单但记录本地上下文体量。
6. **安全**：仅 `127.0.0.1` 监听 + Bearer token；模型/客户端 allowlist；日志脱敏；云端升级默认关闭，需显式开启与确认。
7. **状态与记忆分离**：网关无状态、无长期记忆；长期记忆仍属 SimpleAIBrain；游戏攻略/技能仍属 Unity Bridge。

## 4. 协议建议（最小集）

- `GET /health`：后端、模型、显存/队列状态；
- `GET /v1/models`：暴露 profile/模型映射；
- `POST /v1/chat/completions`：OpenAI 兼容（`stream` SSE、`response_format` JSON schema）；
- `POST /v1/embeddings`（可选）；
- 扩展请求头或字段：`X-Infer-Profile: fast|vision|planner|embed`、`X-Infer-Client: unity-bridge|desktop-pilot`、`deadlineMs`、`priority`、`budgetTokens`；
- 响应附带 `usage`、`latencyMs`、`backend`、`model`，供日志/统计。

## 5. 组件接入方式

- **Unity Bridge**：C# 薄客户端（异步 HttpClient/UnityWebRequest + cancellation），在后台线程/协程请求，帧循环与输入继续运行；超时/失败回退本地 JSON 技能/规则；不把推理放在主线程等待。编辑器/桌面端默认本机服务；移动端可配置远程 endpoint 或无本地网关时禁用。
- **Desktop Pilot**：Node/TS 或 Python 薄客户端；截图/输入在插件本地，快决策/视觉理解调用同一网关；复杂任务可显式升级 `planner`。
- **Houdini/其他 adapter**：以后有需要可通过同一 HTTP 客户端接入（例如工具选择/描述/参数建议），不被强制。
- **Hub**：可提供一个可选的 `infer.*` 管理/健康 adapter（默认关闭）或仅在 `server.status` 展示网关开关；不代理每次推理。

## 6. 落地阶段

1. 独立 sibling 组件（名称待定，例如 `SimpleMCPInfer`）：
   - 先以 Ollama backend 跑通 `/health`、`/v1/models`、`/v1/chat/completions`（含 SSE/JSON schema）、profile 路由、超时/队列/用量日志；
   - `OLLAMA_BASE_URL`、`OLLAMA_MODELS` 本地配置；默认关闭，配置端口/token 后启用。
2. 提供 TS/JS、Python、C# 三个薄客户端（同一协议；C# 用于 Unity Bridge）。
3. 先接 Desktop Pilot 的 `fast/vision`；再接 Unity Bridge 的快速决策/视觉辅助（游戏主循环仍由本地规则/技能兜底）。
4. 需要时再加本地 `planner`/云端 fallback、缓存、embedding；保持本地优先，云端必须显式授权。
