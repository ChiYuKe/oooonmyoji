# AutoFlow Studio 通用离线工作台

此入口需要桌面开发依赖和安装了 `autoflow-device-sdk` 的 Python 环境。启动命令会先编译共享的脚本文件服务。它不加载游戏页面、御魂服务、式神数据或模拟器配置。原有 `npm start` 仍启动完整游戏应用。

在桌面工程目录使用 PowerShell，先确保 `npm ci` 已安装 Electron。默认解释器是上一级目录的 `.venv`，也可以设置 `$env:AUTOFLOW_PYTHON` 为一个可信 Python 解释器的绝对路径。

```powershell
npm run studio -- --project ..\..\autoflow-device-sdk\examples\minimal-project
```

直接运行 `npm run studio` 时可通过“打开项目”选择目录。项目必须含有本地 `scripts` 目录。使用“检查参数”查看默认值；示例项目填入 `{"name":"Studio","count":2}`，保留 `frames.json` 后选择“回放脚本”。回放会执行可信的本地代码，模拟帧不是安全沙箱。工作台限制每次命令运行时间为 30 秒，暂不提供实机运行。

选择已有公开脚本即可编辑，点击“保存”或按 Ctrl+S 将修改写回项目。存在未保存修改时，检查和回放会暂时禁用。切换脚本、刷新、切换项目和关闭窗口时会提示是否放弃修改。若其他程序修改了文件，保存会被拒绝并保留草稿；请先复制草稿到安全位置，再刷新并合并修改。

## 运行工作台测试

```powershell
npm run test:studio
```
