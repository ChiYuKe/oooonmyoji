# 独立离线工作台构建

在桌面工程目录使用已安装开发依赖的 Node.js 24 环境。以下命令先编译共享文件服务，再输出可由 Electron 加载的应用目录。目标的父目录须已存在，构建拒绝覆盖任何已有目录。

```powershell
npm run build:electron
node scripts/stage-studio.cjs ..\..\Studio-offline
$env:AUTOFLOW_PYTHON = (Resolve-Path ..\.venv\Scripts\python.exe).Path
.\node_modules\.bin\electron.cmd ..\..\Studio-offline --project ..\..\autoflow-device-sdk\examples\minimal-project
```

如果从其他 Electron 应用内的终端启动时只进入 Node 模式，请改在普通 PowerShell 中启动，或在启动工作台前运行 `Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue`（仅对当前终端生效）。

应用目录不含游戏数据、原游戏入口、Python 或 Electron 二进制文件，不是 Windows 安装包。可复制到其他位置，使用独立安装的 Electron 和已安装 SDK 的 Python 解释器；移动后请明确设置上面的解释器环境变量。默认的游戏客户端启动命令保持不变。

## 集成验收

```powershell
npm run test:studio
node tests/studio-electron-smoke.cjs
```

集成测试将入口和共享脚本服务复制到临时目录，使用临时项目和独立 Electron 配置。它通过实际渲染页面和预加载桥验证读取、草稿保护、保存、参数检查、取消和回放。只在测试进程内模拟确认框答复，不会打开或修改用户项目。生产入口仍要求用户确认执行可信脚本。
