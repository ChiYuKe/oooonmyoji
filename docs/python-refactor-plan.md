# Python 脚本框架重构交接

更新于 2026-12-26。本轮只改框架、工具、测试和文档，保留现有业务脚本。目标是用户和 AI 共用一个 Python 入口、一套 SDK 和同一份检查结果，最终退役旧图引擎。

## 已完成的可用链路

- 桌面端以 Python 脚本标签作为固定入口，启动时不扫描工作流、不恢复旧画布，不依赖工作流目录。旧布局使用独立存储键保留。可新建、修改、检查、保存、查看日志和截图回放。
- 主进程通过 scripts:run 和 RunScriptRequest 传递入口名、哈希、实例顺序与参数。参数走标准输入，启动时校验磁盘版本。回放与运行执行可信的本机代码。
- 默认命令为 python -m src.oooonmyoji。script-api、list-scripts --with-api、inspect-script 和 run-script 共用签名解析与参数校验。普通编辑不触发脚本执行。
- ScriptJob、DeviceSession 和 RunStatus 独立于动作注册器。旧图准备、嵌套调用和分支恢复放在 workflows/task.py，Python 任务可在禁止导入旧包的进程中执行。game.log 会写入运行事件。
- MCP 独立入口为 python -m src.oooonmyoji.mcp。SDK 查询、静态检查、列出、读取和保存脚本共五项，沿用审批、备份和版本冲突保护。见 [SDK 文档](python-sdk.md) 和 [客户端配置](mcp-client-config.example.json)。
- 主窗口直接挂载 Python 编辑器，设备发现异步执行。已去掉旧画布、队列、文档恢复、节点测试、图编辑设置和对应 IPC。运行日志、设备工具、图鉴、御魂及对弈入口保留。新建、保存、检查命令指向同一编辑器。停止接口为 scripts:stop-all 和 scripts:stop-instance。
- 草稿按项目和文件名缓存，记住最后打开的脚本。恢复时对比草稿的基准哈希与当前磁盘哈希，冲突时保留草稿并禁用保存、运行和回放，可另存为或重新载入。损坏的缓存不会阻止打开磁盘文件。
- runtime/supervisor.py 直接提交 ScriptJob 并保持设备顺序。多实例先整体检查，再持锁入队，部分提交失败时取消已提交实例。runtime/group.py 只依赖组策略与记录元数据。旧命令、解析及重试逻辑已移至 workflows/supervisor.py，按需加载，发布版排除。
- Windows 便携版与安装版共用 desktop/scripts/desktop-package.cjs。主进程按入口依赖打包，渲染端按 Vite 本次输出清单 .vite/release.json 发布，保留两个 Worker，排除历史残留和演示页。保留公共 UI 样式 legacy/ui.css。Python 发布过滤器排除旧工作流、插件、动作和图测试模块。

## 12 月 26 日第二轮进展

- runtime/runner.py 的 TaskRunner 只接受 ScriptJob。DeviceRun 管理连接、锁、截图和清理。worker.py 不再回查旧配置，旧图执行移入发布包外的 workflows/runner.py。
- 多实例等待会处理共享 OCR 请求，等待单个结果也会检查进程存活。异常退出时记录 interrupted，替换进程后可继续运行。tests/test_script_processes.py 的六个真实 spawn 用例使用模拟设备与 OCR 回执。
- 运行记录改用 script、source_hash、output、failed_step 和 error_location。桌面运行状态与日志标题改用 script，运行和回放都能定位步骤外的错误。SDK 改用 ScriptTimeoutError。
- runtime/script_modules.py 收集 scripts 包的静态依赖。已验证相对导入、跨次更新、异常恢复缓存和整数边界。动态导入限制见 [SDK 说明](python-sdk.md)。

## 12 月 26 日第三轮进展

- 在 Node 24.12.0 上独立调用 copyDesktopBuild 复现 -1073740791（0xC0000409）：已完成图标和 HTML，最后一个调用为 fs.cpSync 递归复制 fonts/harmonyos-sans-sc。改用 lstatSync、readdirSync 和 copyFileSync，拒绝链接等非普通条目。组装增加阶段日志。未断言具体 Windows/Node 底层缺陷。
- 第二处问题是宿主传入 ELECTRON_RUN_AS_NODE=1，导致产品退出码为 0 却没有探针报告。verify-portable.cjs 只在子进程移除此变量，并记录程序名和失败状态。desktop 下 npm.cmd run verify:portable 已通过，CPU 临时包 6.50 GB，内嵌 Python 导入、真实 Electron 主进程、编辑器打开、中文入口保存回读、签名检查和 SDK 查询通过。探针替代设备发现，成功后清理临时包，不是可分发成品。
- SDK 嵌套事件改用 step_path、name、action，截图、实时帧、桌面实时视图、运行日志与回放测试同步更新。旧记录的图字段仅用于兼容读取。日志按完整步骤路径配对。
- 桌面与 MCP 在审批后、版本检查前通过 scripts/.<文件名>.lock 目录互斥，冲突返回忙，正常结束或异常会释放。若强杀写入进程留下锁，确认两端都已停止保存后再手动移除对应空目录。锁不约束外部编辑器。桌面按换行转换后的大小再次检查 2 MB 上限。便携包跳过脚本锁及临时文件。

## 下一轮执行顺序

### 1. 运行时与历史兼容

- desktop/release 下 verify-fX8jay、verify-eFzV5J、verify-XGbUIC 和 test-copy-* 均为异常中断的临时目录，不得发布。首个目录此前清理被拒绝，未绕过。
- 核对历史、配置和计划任务引用。继续复查设备调用阻塞、动态模块和跨进程保存竞争，补充双进程同时写入压力测试。

### 2. 桌面端剩余清理及实包验证

- 旧画布和工作流源码、部分 CSS、单元测试、类型声明仍在仓库。生产主进程使用 ProjectResources，预加载使用 StudioApi。后续排查 shell/docking、popout、公共快捷键、OnmyojiDesktopApi、旧 ProjectService 和编辑器测试依赖，逐项删除无用代码。保留工作区已有的其他改动，业务脚本以后单独重写。
- 目前验证了真实复制后的应用文件，未安装完整 Windows 发布包。用独立输出目录检查便携版、初始安装版、全量安装版，验证主题、弹出窗口、图鉴、御魂、对弈、视觉工具、运行日志和脚本目录可写性。打包目前跟踪静态相对 require，若引入动态模块，需补充打包规则与测试。

### 3. 性能和实机验收

- 在空闲机器重复下面的离线基准。采集真实 MuMu 截图、识别、OCR、点击反馈、进程启动和多实例调度的中位数、P95、CPU 和内存。区分首次模型加载与热运行。使用测试设备及无副作用场景，勿直接运行现有业务脚本。
- 真实设备及模型 OCR 的集成测试默认跳过。确认设备授权、设备编号和测试内容后再启用。跟进既有斗技引擎 64 项失败，避免把它们归为脚本重构引起。
- 清理文档中的旧教程、默认项目样例及废弃测试。工作树已有多处用户尚未提交的画布、MCP、斗技及工作流改动，逐项核对差异，不要整体回退、删除或覆盖。业务脚本重写不在本轮范围。

## 离线基准

项目根目录运行 .venv/Scripts/python.exe -m tests.benchmark_python_sdk。2026-12-24 本机首次记录如下。测试当时有并行回归任务，仅作为基线。图像为 1920×1080 合成帧，搜索区域 240×180，模板 40×30。不包含设备传输或真实触控延迟。

| 项目 | 样本 | 中位数 ms | P95 ms |
| --- | ---: | ---: | ---: |
| 简单入口解析 | 500 | 0.0185 | 0.0677 |
| 区域识别 | 100 | 2.94185 | 3.7189 |
| 同一帧缓存查询 | 2000 | 0.0004 | 0.0006 |
| 模拟点击入队 | 500 | 0.0002 | 0.0006 |
| 新进程查询 SDK | 10 | 172.68855 | 183.5945 |

## 回归命令

在项目根目录使用 PowerShell 执行。全量桌面测试包含独立的斗技引擎。

    .venv/Scripts/python.exe -m pytest -p no:cacheprovider -q
    .venv/Scripts/python.exe -m tests.benchmark_python_sdk
    Set-Location desktop
    npm.cmd run build
    npm.cmd run build:renderer-tests
    node --test tests/*.test.cjs
    .\node_modules\.bin\electron.cmd scripts/python-workbench-smoke.cjs
    .\node_modules\.bin\electron.cmd scripts/python-startup-smoke.cjs

测试重点为 tests/test_script_isolation.py、tests/test_native_scripts.py、tests/test_group_wait.py、desktop/tests/runtime-concurrency.test.cjs、desktop/tests/recovery-consistency.test.cjs、desktop/tests/desktop-package.test.cjs 和 desktop/tests/python-package.test.cjs。完整启动冒烟测试使用临时项目，按发布规则复制主进程依赖、预加载脚本与前端产物，调用真实 Python 子进程。设备和部分主进程服务由测试替身提供，未启动完整安装程序。

## 第二轮停止点

2026-12-26，5 小时额度接近 10% 时停下。Python 全量 798 通过、2 跳过。桌面构建成功，两组 Electron 冒烟和 23 项重点测试通过。桌面全量 2106 通过、64 失败，与上轮相同。Ruff、11 个核心文件的 mypy、git diff --check 通过。旧图 graph_compile.py 和 engine.py 的两处类型错误未处理。

完整便携版、安装包、真实模拟器和模型 OCR 尚未通过验收。未改业务脚本，未提交或发布。

## 第三轮检查点

追加：修复旧组尚未结束时已释放实例被复用、停止按钮误命中旧组导致新任务继续运行的问题。按活动 run_id 定位取消对象。新增四个真实 spawn 进程、两组共享 OCR 模拟回执及逆序等待测试，以及旧组未结束时单实例复用取消测试。test_script_processes、test_group_wait、test_supervisor_integration 合计 22 通过、1 跳过，Ruff 和差异检查通过。下方全量结果在新增两项前取得。

2026-12-26，Python 全量 800 通过、2 跳过。桌面脚本文件、日志与打包相关 17 项通过。npm.cmd run verify:portable 两次完整构建通过，最后一次包含实时视图变更。Ruff 定向检查、git diff --check 通过。本轮没有重跑斗技全量测试。尚未验证 GPU 完整便携版、两类安装包和授权实机 OCR。业务脚本未改，未提交或发布。当前未获得 5 小时额度读数。

本轮追加：保存锁目录的清理对外部删除保持幂等。桌面 TypeScript 构建、3 项脚本文件测试和 Python authoring/process 14 项测试通过。一次组合命令中的 Python 路径因工作目录在 desktop 而失败，随后从项目根目录正确补跑通过；不是代码失败。

本轮继续检查生产主进程引用：ProjectService、workflowTestService、testNodeTransfer 目前未被 desktop/src/main 的主入口引用，仍保留源码供旧测试和历史页面使用，未贸然删除。动态脚本模块仅跟踪静态 scripts.* 导入，计算导入名不在静态发布依赖中，现有测试覆盖相对导入、跨次更新和异常恢复。工作树包含大量既有业务、斗技和工作流改动，均保留。

最终追加：desktop/tests/desktop-package.test.cjs、python-package.test.cjs、script-files.test.cjs、script-log.test.cjs、runtime-log.test.cjs 合计 17 项全部通过。便携版最后一次 verify:portable 已通过，Python 全量 800 通过、2 跳过，关键并发测试 22 通过、1 跳过。由于本会话没有剩余额度百分比读数，按交接约定在当前检查点停止；后续从 GPU 完整包、安装包和真实设备 OCR 验收继续。

## 继续验收

2026-12-26：`npm.cmd run package:win:initial` 成功。生成初始 NSIS 安装包 [AutoFlow-Studio-Initial-Setup-0.1.0.exe]，文件约 154 MiB；同时生成 GPU 全量便携目录 `AutoFlowStudio-win-x64`，约 9.57 GB。`runtime-manifest.json` 的 CPU、GPU core 和 GPU math 三个 ZIP 均存在且 SHA-256 与清单一致（CPU 约 3.57 GB，GPU core 约 1.23 GB，GPU math 约 0.92 GB）。安装程序实际安装到系统和真实 GPU OCR 尚未执行，避免改变当前机器环境；下一步应在隔离测试目录运行安装器，再执行启动探针和 OCR 集成测试。

CPU 全量 NSIS 追加验证：内置运行时导入检查最初使用 `import cv2, paddle, paddlex, jsonschema`，在 Windows 会因 DLL 加载顺序触发 torch/shm.dll WinError 127；改为 `import cv2, paddlex, paddle, jsonschema` 后通过。随后 electron-builder 在生成约 6.5 GB 的 NSIS 数据包时失败，错误为 `makensis.exe failed creating mmap`；改用 ASCII `subst X:` 路径仍失败，确认是 NSIS/大文件 mmap 限制而非中文路径。初始安装包仍可用，CPU 全量目录和 GPU 资源包可用；全量 CPU NSIS 安装包需改为分包安装或其他安装器方案。

补充检查：初始安装阶段目录包含 Electron 入口、`resources/app/package.json`、通用配置、运行时清单和使用说明，共 1,076 个文件、约 445 MiB。离线 SDK 基准刷新为：入口解析中位数 0.01785 ms/P95 0.0566 ms，区域识别 2.3263/3.1108 ms，同帧缓存 0.0003/0.0005 ms，模拟点击 0.0003/0.0005 ms，新进程 SDK 查询 152.75085/163.5696 ms。

新增 `npm.cmd run verify:initial-stage`，以流式 SHA-256 校验初始安装阶段的入口文件和 CPU/GPU 运行时清单，已通过（5 个必需文件、2 个运行时变体）。该验证不执行安装器，不改变系统安装状态。

`package-windows-installer.cjs` 现在在调用 NSIS 前统计阶段目录；超过 4 GiB 会直接提示使用初始安装版或分包方案，避免再次等待大文件压缩后才收到 `failed creating mmap`。

已实际运行该脚本验证提前退出：6.56 GB 阶段目录在 NSIS 启动前直接报出可读错误并退出码 1，未再生成或覆盖安装器。

初始安装校验还确认默认 `ocr.use_gpu=false`，并且配置不含旧的 `workflow_dir`、`action_dir`、`tasks` 字段。

安装包脚本改动后的桌面回归：desktop-package、python-package、script-files 共 6 项全部通过。

新增发布脚本的 Node 语法检查和 `git diff --check` 也通过。真实执行 NSIS 安装器和 GPU OCR 仍需隔离机器或明确授权，当前没有把它们标记为已验收。

`package-initial-installer.cjs` 现在在 electron-builder 完成后强制检查主 `.exe` 已生成，避免只看到目录输出却漏掉安装器缺失。

已重新检查 `release/initial-installer`：主安装器 161,859,346 bytes、blockmap 169,300 bytes 和 builder-debug.yml 均存在；初始阶段清单校验继续通过。

初始阶段校验现在同时比较每个 CPU/GPU ZIP 的文件大小和 SHA-256，已通过。

GPU 便携目录运行时探针：`torch 2.11.0+cu128` 可在加入各 `nvidia/*/bin` DLL 目录后导入，`torch.cuda.is_available()` 可调用；但当前机器的 Paddle CUDA 导入仍报 WinError 127（`nvidia/cublas/bin/cublas64_12.dll` 依赖加载失败），即使 PATH 和导入顺序调整也未解决。未将 GPU OCR 标为通过；需要在带匹配 NVIDIA 驱动和完整 Paddle CUDA 依赖的测试机继续验收。

随后在 `script_cli.configure_windows_runtime_dlls()` 注册目录后，单独 `import paddle` 成功（3.3.0）；但 Paddle、PaddleX、Torch 混合导入仍有 CUDA DLL 冲突（cublas/cudnn）。该启动辅助已保留，真实 OCR 仍需匹配驱动机器和实际引擎路径验证。

实际 OCR 模块 `PaddleOcrEngine` 初始化前也注册同一组 DLL 目录，避免只有 CLI 入口才生效。打包 GPU 阶段复制最新模块后，直接调用 `_configure_windows_cuda_dlls()` 再导入 Paddle 3.3.0 成功；native scripts 13 项和 Ruff 通过。PaddleX/Torch 混合导入与真实 GPU 推理仍待匹配驱动机器。

DLL 搜索句柄现在由模块级列表持有，避免 `os.add_dll_directory()` 返回对象被回收后搜索路径失效。Ruff 和 native scripts 13 项回归继续通过。

GPU DLL 启动改动后的 Python 全量回归：802 通过、2 跳过。

新增 `npm.cmd run verify:gpu-runtime`，分别启动隔离 Python 子进程探测 GPU 便携目录中的 Paddle 和 Torch，避免两套 CUDA DLL 在同一进程中互相污染。当前阶段探针通过：Paddle 3.3.0，Torch 2.11.0+cu128，`torch.cuda.is_available()` 为 `True`。这证明运行库可加载；尚未执行真实 PaddleOCR 模型推理。

已通过 npm 命令再次执行同一探针，结果一致，退出码 0。

GPU 探针 Node 语法检查和差异检查通过；一次从项目根目录调用 desktop 脚本的路径误用已在 `desktop` 工作目录下正确补跑，不是代码失败。

检查当前用户目录未发现 `.paddlex` 或 `.paddleocr` 模型缓存，因此本机无法在不联网下载模型的情况下做真实 PaddleOCR 推理；GPU 运行库探针仍是当前可重复的最高层级验证。

初始安装器随后以 NSIS `/S /D=` 安装到 `desktop/release/installed-test` 隔离目录，生成 1,077 个文件。安装后的 `AutoFlow Studio.exe` 启动 5 秒后正常退出、退出码 0；未使用系统默认安装路径。该目录是验收临时产物，不能当作发布目录。

隔离安装验证完成后已删除 `release/installed-test` 临时目录，保留初始安装器和正式发布资源。

用户实际启动初始安装器时出现 `resources:install` 下载失败。已用 PowerShell HEAD 验证当前清单 CPU URL 返回 HTTP 404，根因是 `runtime-v0.1.0` Release 资源尚未发布，而不是安装器解压或 GPU 检测失败。资源下载错误现在会显示具体 HTTP 状态和 URL；打包脚本支持 `ONMYOJI_RUNTIME_RELEASE_BASE_URL` 覆盖发布地址，并在输出中打印最终地址。新增下载错误回归测试，runtime-resources 7 项全部通过。

再次搜索 `desktop/src/main` 的生产引用，`projectService.ts` 只包含自身导出，未被主进程、预加载或其他主进程模块导入；`workflowTestService.ts` 和 `testNodeTransfer.ts` 也无主进程引用。由于这些文件仍被旧测试/历史页面路径保留，本轮只确认并记录，不直接删除。

发布包测试同时确认 Electron 依赖闭包不包含 `projectService`、workflow 或 graph compiler 文件，因此这些遗留源码不会进入便携发布包。

OCR 启动改动后的桌面 TypeScript 主进程、renderer 测试构建和 17 项发布/脚本/日志重点测试全部通过。

最新源码重新执行 `npm.cmd run verify:portable`：CPU 便携包重新组装 6.50 GB，内置 Python 和真实 Electron 启动探针通过，编辑器、保存、检查和 SDK 查询均通过。

最终轻量检查：Ruff（`script_cli.py`、`vision/ocr.py`）、三个发布脚本 Node 语法检查和 `git diff --check` 全部通过。

再次执行 `npm.cmd run verify:initial-stage` 通过，初始安装阶段的 5 个必需文件、配置约束、CPU/GPU 两个变体、大小和哈希仍一致。

下载失败根因已进一步确认：GitHub `runtime-v0.1.0` Release 实际存在，但已上传文件名为 `Onmyoji-Studio-Runtime-...`，生成清单使用了错误的 `AutoFlow-Studio-Runtime-...` 前缀。已修正 `package-initial-installer.cjs` 的三个资源文件名；对修正后的 CPU、GPU core、GPU math URL 做 HEAD 验证，均返回 HTTP 200。原第 142 行“Release 尚未发布”的判断已被这一证据修正。

已重新运行 `npm.cmd run package:win:initial`，初始安装器和 GPU 全量目录重新生成；新清单使用 `Onmyoji-Studio-Runtime-*` 文件名，`verify-initial-stage.cjs` 通过。CPU 资源约 3.60 GB，GPU 全量目录约 9.63 GB。

修正后最终运行时回归：runtime-resources 7 项通过，初始阶段校验通过，GPU 运行时探针通过（Paddle 3.3.0、Torch 2.11.0+cu128、CUDA=True）。

对修正后的 CPU Release URL 发起 Range 请求，返回 HTTP 206、1,024 bytes、`application/octet-stream`，确认实际下载端点可访问；未下载完整 1.1 GB 资源。

尝试用正式 `RuntimeResourceManager` 完整下载 CPU 资源时，Node/Undici 在大文件传输阶段返回 `TypeError: fetch failed`，未完成下载。已修复网络异常提示，现会保留具体 URL 和底层错误；新增网络异常测试后 runtime-resources 8 项全部通过。Range 请求和资源清单证明地址正确，完整下载仍受当前网络长连接限制。

资源管理器现在对每个 artifact 的网络请求最多重试 3 次，失败信息保留 URL、底层错误和重试次数。新增短暂断线后成功的事务测试，runtime-resources 现为 9 项全部通过。

重新生成的初始安装器已再次安装到隔离目录，安装后 `resources/runtime-manifest.json` 包含 `Onmyoji-Studio-Runtime-*` 正确文件名；随后删除隔离目录。

曾尝试把 Release URL 检查做成 Node 探针，但当前 Node/Undici 网络环境对 GitHub 连接到 `127.0.0.1:443`，不适合纳入发布脚本，已删除该探针；URL 可访问性以 PowerShell HEAD/Range 验证为准。

最终桌面回归：主进程和 renderer 测试构建通过，runtime-resources、desktop-package、python-package、script-files 合计 15 项全部通过，`git diff --check` 通过。
