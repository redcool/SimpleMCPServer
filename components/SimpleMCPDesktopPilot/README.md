# SimpleMCPDesktopPilot — 独立桌面控制插件（默认关闭）

SimpleMcpServer 的独立插件（contractVersion 1），通过 hub 配置 `desktopPilot.enabled:true` + `desktopPilot.path` 显式启用；默认不加载、不产生 `desktop.*` 工具。

## 能力（Windows 优先 MVP）

- `desktop.status`：模式、网关、任务状态
- `desktop.observe`：本地截图到 `data/screenshots/`（PowerShell + System.Drawing）；默认裁剪**当前活动窗口**（`captureScope:"activeWindow"`，可传 `scope:"screen"` 或配置 `captureScope:"screen"` 切全屏，失败自动回退全屏）；默认按 `captureMaxWidth`（默认 1280，0 关闭）等比缩放以降低视觉 token，并返回 `width/height/originalWidth/originalHeight/scale/screenLeft/screenTop/scope/windowTitle`；`desktop.act` 中带 `space:"image"` 的 `move/click` 会自动映射回实际屏幕坐标，不写 `space` 则按实际屏幕坐标处理
- `desktop.set_mode`：`dry-run`（默认）/`background`/`guide`/`drive`；切到 `drive` 需要 `confirm:true`
- `desktop.act`：受控动作数组（`move/click/scroll/type/press/wait`）；非 drive 只返回计划
- `desktop.task.run`：截图（缩放）→ SimpleInfer 规划（JSON，坐标用 `space:"image"`）→ 映射执行循环（异步，`taskId`）
- `desktop.task.status` / `desktop.stop`

## 安全（人优先 / 非独占）

- 默认 `dry-run`，不会移动鼠标/发送键盘；
- `drive` 必须显式 `desktop.set_mode({mode:"drive",confirm:true})`，并默认只授予 **120 秒时间受限租约**（`leaseSeconds` 可设 5–600），到期自动回到 `dry-run`；
- `drive` 期间启动非阻塞 `guard.ps1`：只通过 `GetAsyncKeyState` 观察 **Esc**，不安装键盘钩子、不吞任何键鼠事件；用户按 Esc 即写入停止标记、立即停止任务并回到 `dry-run`，不会独占键盘；
- `drive` 期间同时显示**桌面顶层占用提示窗口**（`overlay.ps1`，TopMost、不抢焦点）：提示“DesktopPilot 正在接管鼠标和键盘 · 按 Esc 立即停止 · 租约倒计时”；停止/到期/按 Esc 后自动关闭；`desktop.status.overlayActive` 可查；
- 每次真实动作前检查租约与 Esc 停止标记；`desktop.stop` 也会立即释放回 `dry-run`；
- 设计建议：优先后台/UIA 操作而非抢占物理鼠标；真实用户输入永远优先；如未来确需独占键盘（仅限特殊游戏/原始输入），必须单独二次授权、显示倒计时并自动释放；当前 MVP 不提供独占模式；
- 不支持脚本执行/文件删除/命令行；只允许白名单动作；
- 任务预算：`maxSteps`（1–20）、`maxTokens`、超时；
- `desktop.observe` 默认只保存本地；规划请求发往本机 SimpleInfer 网关（`http://127.0.0.1:11435`）。

## 接入 hub

本地 `config.json`：

```json
{
  "desktopPilot": {
    "enabled": true,
    "path": "H:/ai_works/SimpleMcpServer/components/SimpleMCPDesktopPilot",
    "gatewayUrl": "http://127.0.0.1:11435",
    "visionProfile": "vision",
    "maxSteps": 5,
    "maxTokens": 800
  }
}
```

`enabled` 缺省或 false 时不加载；工具在 profile `desktop` 或 `full` 下可见，默认 `gateway` 仍只 6 个工具。
