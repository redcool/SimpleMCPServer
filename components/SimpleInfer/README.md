# SimpleInfer — 共享本地推理网关（MVP）

零第三方依赖的本地 sidecar，OpenAI 兼容 HTTP/SSE，后端当前为 Ollama。默认手动启动/默认关闭；只监听回环地址。

## 启动

```powershell
cd H:\ai_works\SimpleMcpServer\components\SimpleInfer
$env:OLLAMA_MODELS = "H:\AI\Ollama\models"   # Ollama 服务端（已运行在 11434）
node server.mjs
```

默认 `http://127.0.0.1:11435`，配置文件 `config.json`：

- `profiles`（本机当前路由）：
  - `fast` → `qwen2.5:1.5b`（低延迟文本/快速决策，0.92 GB）
  - `vision` → `qwen2.5vl:3b`（桌面截图常规视觉规划，2.98 GB）
  - `vision-hq` → `qwen3-vl:8b`（高精度视觉/复杂 UI，5.77 GB）
  - `planner` → `qwen3-vl:8b`（复杂规划）
  - `embed` → 空（未配置，按需再接）
- `token`: 可选 Bearer token（设置后除 `/health` 外都校验 `Authorization: Bearer ...`）
- `maxConcurrent`、`timeoutMs`、`ollamaUrl`
- `keepAlive`（默认 `15m`）与 `warmupProfiles`（默认 `["fast","vision"]`，启动后台预热，减少首包冷启动延迟）

可用环境变量覆盖：`SIMPLE_INFER_HOST/PORT/TOKEN/OLLAMA_URL/TIMEOUT_MS/MAX_CONCURRENT/LOG_DIR`。

## 接口

- `GET /health`：服务、后端、profile、队列、累计用量
- `GET /v1/models`：profile 列表（`fast` / `vision` / `vision-hq` / `planner` / `embed`）
- `POST /v1/chat/completions`：OpenAI 兼容（`stream=true` 时 SSE；支持 OpenAI 风格 `image_url` data URL → Ollama images；`max_tokens`、`temperature`、`response_format`）
- `POST /v1/embeddings`：转发 Ollama `/api/embed`（需配置 `embed` 模型）

扩展头：`x-infer-profile: fast|vision|vision-hq|planner`（覆盖 `model`）、`x-infer-client: unity-bridge|desktop-pilot`、`x-infer-priority: high|normal`。

## 速度优化建议

- 快速文本决策用 `fast`，不要用视觉模型；
- 桌面常规 UI 用 `vision`（3B，更快），复杂/模糊画面才升级 `vision-hq`（8B）；
- 截图端尽量缩放/裁剪活动窗口，减少图像 token；
- 高频动作优先规则/命令语法，模型只做非确定决策。

每次请求记录到 `logs/usage.jsonl`（含 prompt/completion tokens、延迟、客户端、profile）；不记录图片内容/提示词正文。

## 分层定位

- Unity Bridge 和 Desktop Pilot 作为薄客户端直连此网关；Hub 不代理推理热路径；
- 默认关闭：不启动服务时组件照常工作，各自退回本地规则/技能；
- 本地优先；云端模型后续通过同一 OpenAI 兼容协议接入，默认禁用。
