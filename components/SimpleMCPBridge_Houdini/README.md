# SimpleMCPBridge_Houdini

轻量 Houdini 适配组件：通过 `hython` 启动 MCP stdio adapter，并可选通过 Houdini GUI 内 HTTP bridge 操作当前打开的 GUI 场景。hub 不需要内置 Houdini 逻辑，只按 `mcpServers` 和 `houdini` profile 路由。

## 两种执行目标（同一个工具集自动切换）

- **GUI 模式**：Houdini GUI 运行时，`456.py` 启动 `houdini_gui_bridge.py`（`127.0.0.1:28111`）；adapter 每次调用检测到桥可达就把工具请求转发到 GUI 主线程（`hdefereval.executeInMainThreadWithResult`），操作当前打开的 hip 场景。
- **Headless 模式**：Houdini GUI 未打开/桥不可达时，自动回退到 adapter 自己的 `hython` 无界面 `hou` 会话；也可以显式指定目标。

每个工具都有可选参数 `target`：

- `auto`（默认）：有 GUI 桥就用 GUI，否则用 headless hython；
- `gui`：强制 GUI（桥不可达时报错）；
- `headless`：强制当前 adapter 的 headless hython 会话。

## 前置条件

- 本机 Houdini 授权可用：`hython.exe -c "import hou; print(hou.applicationVersionString())"` 正常；
- 需要 SideFX license server (`hserver`) 运行；
- 脚本兼容 Python 2.7/3；Houdini 18.5 自带 Python 2.7，**Houdini 22.0 自带 Python 3.13**（已在 Houdini 22.0.429 实测 headless adapter 17 工具与 health 正常）。
- 默认配置可指向 Houdini 22 的 `hython.exe`；Houdini 22 的 `456.py` 需安装到 `$HOUDINI_USER_PREF_DIR\scripts\456.py`（本机为 `D:\Users\Admin\Documents\houdini22.0\scripts\456.py`）。

## 接入 hub

`config.json`：

```json
{
  "name": "houdini",
  "command": "D:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe",
  "args": ["H:/ai_works/SimpleMcpServer/components/SimpleMCPBridge_Houdini/houdini_mcp_server.py"],
  "toolsPrefix": "houdini",
  "enabled": true
}
```

重启 hub 后，工具以 `houdini.*` 注册；可在 hub 请求 `?profile=houdini` 直接看到，或经 `tools.catalog({prefix:"houdini"})` + `tools.call` 使用（默认 gateway 瘦身模式）。

## GUI 自动启动安装

将本目录的 `456.py` 复制为 Houdini 用户偏好目录的 `scripts/456.py`：

```powershell
Copy-Item H:\ai_works\SimpleMcpServer\components\SimpleMCPBridge_Houdini\456.py "D:\Users\Admin\Documents\houdini22.0\scripts\456.py"
```

（通用位置：`$HOUDINI_USER_PREF_DIR\scripts\456.py`；本机 Houdini 22 偏好目录为 `D:/Users/Admin/Documents/houdini22.0`，Houdini 18.5 为 `D:/Users/Admin/Documents/houdini18.5`。）

`456.py` 在 Houdini 打开/加载 hip 时运行，自动启动 GUI bridge。若移动组件目录，请同步修改 `456.py` 里的 `_BRIDGE_DIR`。启动日志在组件目录 `houdini_gui_bridge.log`，错误日志 `houdini_pythonrc_error.log`。

验证：

```powershell
Invoke-RestMethod http://127.0.0.1:28111/health
```

返回 `ok=true`、`pid`、`houdini` 信息即成功。关闭 Houdini 后桥消失，adapter 自动回退 headless。

## 工具（原始名；hub 加 `houdini.` 前缀）

`health`、`scene.new`、`file.open`、`file.save`、`node.list`、`node.create`、`node.delete`、`node.connect`、`node.disconnect`、`node.info`、`node.rename`、`node.flags`、`node.list_types`、`node.cook`、`parm.list`、`parm.get`、`parm.set`、`geometry.info`、`geometry.points`、`geometry.prims`、`execute_python`

- 每个工具返回 JSON 文本；错误返回 `isError` + traceback。
- Houdini 22 新增发现/编辑工具：`node.list_types`（按分类/关键词发现新节点类型）、`node.rename`、`node.flags`（bypass/display/render/template/lock/selectable）、`geometry.prims`（图元分页摘要）。USD/Solaris、Karma 渲染、PDG/HDA 等高级能力目前仍可通过 `execute_python` 访问，后续需要时再增加受控专用工具。
- `execute_python` 在 hub 侧按名称 `.execute_python` 受 `evalEnabled` 门控（关闭时隐藏并拒绝）。
- GUI bridge 只监听 `127.0.0.1:28111`；端口用环境变量 `HOUDINI_GUI_BRIDGE_PORT` 修改，adapter 地址用 `HOUDINI_MCP_GUI_URL` 或 `--gui-url` 修改。

## 文件

- `houdini_mcp_server.py`：stdio MCP adapter（hython 运行）；自动选择 GUI/headless。
- `houdini_tools.py`：共享 `hou` 工具实现。
- `houdini_gui_bridge.py`：Houdini GUI 内 HTTP bridge，主线程执行工具。
- `456.py`：Houdini 启动加载器（复制到用户偏好 `scripts/456.py`）。
