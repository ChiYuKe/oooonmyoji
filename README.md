# AutoFlow Studio（通用自动化底座）

本工作区使用 MuMu 的 `external_renderer_ipc.dll` 作为低延迟截图和触控
后端，提供视觉识别、PaddleOCR、原生 Python 脚本、多实例调度和
本机 CLI。ADB 是显式配置的兼容后端，并只在任务边界作为原生后端的降级选项。

## 从 GitHub 开始开发

Windows x64 需安装带 py 启动器的 Python 3.12、Node.js 24 和 Git。在同一父目录执行以下命令。

```powershell
git clone https://github.com/ChiYuKe/autoflow-device-sdk.git
git clone https://github.com/ChiYuKe/oooonmyoji.git
cd oooonmyoji
.\setup-dev.bat
.\desktop\start-desktop.bat
```

初始化脚本会建立虚拟环境、安装可编辑 SDK 和桌面依赖，并在缺少本机配置时复制示例。基础开发不包含 OCR 模型及推理引擎。按需安装下文所列 GPU 依赖，或在虚拟环境中安装 `paddleocr==3.7.0 paddlepaddle==3.3.1` 并将 `ocr.use_gpu` 设为 false。两种 Paddle 后端请选择其一。

在 `desktop` 目录运行 `npm run package:win:initial` 生成轻量安装包。安装程序使用仓库中固定的资源清单，用户可在首次运行时选择 CPU 或 GPU。离线版和便携版还需要准备本地嵌入式 Python、运行依赖及 OCR 模型。

## 新建脚本

[Python SDK 调试与离线回放](docs/python-sdk.md) 介绍弹窗处理、模拟设备、截图回放和错误定位。

推荐直接编写 [Python 脚本](scripts/README.md)。在 `scripts/` 新建文件并定义 `run(game, ...)`，参数默认值会生成桌面表单。桌面端启动即打开「Python 脚本」，可以直接新建、编辑和调试。Ctrl+Enter 检查当前草稿，Ctrl+S 保存。选择「截图回放」可以用本地截图离线验证，勾选实例后点「运行」会控制真实设备。Python 入口直接使用设备、识别和进程调度。

- [活动循环](scripts/活动循环.py) 展示单实例脚本。
- [御魂](scripts/御魂.py) 和 [觉醒](scripts/觉醒.py) 共用 [组队操作](scripts/_party.py)。
- 运行 `.venv/Scripts/python.exe -m src.oooonmyoji run-script 御魂.py --check --set 轮数=1` 可以离线检查入口和参数。正式运行会执行本机 Python 代码，请只选择可信脚本。

[文档索引](docs/README.md) · [架构与开发约定](docs/ARCHITECTURE.md)

## 目录结构

- `integrations/soul-community/`：Cloudflare Worker 和数据库迁移。
- `artifacts/cache/`：Ruff、mypy 和 pytest 的本地缓存。
- `datasets/hyakki/`：百鬼夜行训练数据，预训练权重放在 `weights/`，本地验证结果放在 `runs/`。
- `scripts/`：业务入口和共享 Python 模块。
- `src/oooonmyoji/`：脚本 SDK、调度、设备和视觉识别。
- `desktop/`：Electron 工作台及打包工具。
- `assets/`：模板、画面定义与图标资源。
- `config/`：设备配置和按用途拆分的依赖清单。

## 安装和配置

运行环境是 Windows、64 位 Python 3.12、MuMu Player 12。安装依赖：

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r config/requirements/base.txt
```

PaddleOCR 3.x 需要同时安装 PaddleOCR 包和 PaddlePaddle 推理引擎，二者已
一并列在 `config/requirements/base.txt` 中。当前使用 CUDA 12.9 GPU 推理包；首次创建
OCR 引擎时会下载中文模型，并在 OCR 工作进程中共享一份模型。

首次配置时将 `config/config.example.json` 复制为 `config/config.json`，按本机情况设置设备。已有配置无需覆盖。

`mumu_path` 可以留空，底座会在常见 MuMu 安装目录中查找原生 DLL 和
`adb.exe`；需要固定 ADB 可执行文件时填写 `adb_path` 的绝对路径。ADB
实例必须填写 `adb_serial`，例如 `127.0.0.1:16384`。如果 MuMu 的 ADB
`wm size` 返回竖屏尺寸，后端会以截图 PNG 的实际可见尺寸为准。

`discover_mumu_instances: true` 会调用 MuMu 自带的 `MuMuManager.exe`，自动
合并所有已完成 Android 启动的原生实例。`instances` 中的同索引条目作为包名、
实例 ID 和回退端口的显式覆盖；后续三开、四开不需要继续增加配置。运行
下面的 `list-instances` 命令可查看当前解析结果。

## 游戏资源数据更新（式神、御魂）

图鉴、配装和斗技模拟用的式神面板、头像、技能、御魂套装目录与套装图标都内置在仓库里，来自网易公开资源；
更新只需联网，不使用游戏账号或登录凭据：

```powershell
.\.venv\Scripts\python.exe -m src.oooonmyoji.tools.update_shikigami_data   # 式神目录、面板、头像、技能与技能图标
.\.venv\Scripts\python.exe -m src.oooonmyoji.tools.fetch_soul_icons        # 御魂套装图标，新套装自动发现
.\.venv\Scripts\python.exe -m src.oooonmyoji.tools.fetch_soul_catalog      # 御魂套装目录与式神面板 → desktop/src/shared/soul-catalog-data.ts
```

游戏上新御魂后先跑 `fetch_soul_icons`（它会读藏宝阁官方套装表，把新编号补进
`assets/soul-icons/manifest.json` 再下载图标），再跑 `fetch_soul_catalog` 刷新套装目录和式神面板。
`fetch_soul_icons` 支持 `--offline`（只刷新清单里已有编号）和 `--ids <编号>`（追加官方表还没有的编号）。
式神数据的细节见 [docs/shikigami-data-update.md](docs/shikigami-data-update.md)，套装图标见
[assets/soul-icons/README.md](assets/soul-icons/README.md)。

## 桌面端运行

日常使用统一从独立的 **AutoFlow Studio** 桌面端（`desktop/`，Electron）操作。它直接读取项目
根目录的 `scripts/`、`assets/`、`config/` 和 Python 引擎，不依赖 VS Code 或旧插件；双击
`desktop/start-desktop.bat`，或在 `desktop/` 下执行 `npm install` 后 `npm start`
（开发模式 `npm run dev`），细节见 [desktop/README.md](desktop/README.md)。

- **停止**：协作取消当前运行。
- **运行日志**：查看步骤和奖励统计。

桌面端默认使用项目的 `.venv/Scripts/python.exe` 和 `config/config.json`，不需要另外填写
解释器路径，也不需要单独打开终端。

## 脚本 CLI

在项目根目录运行。前两条用于查看脚本和 SDK，第三条检查脚本参数，最后一条查看设备：

```powershell
$py = '.\.venv\Scripts\python.exe'
& $py -m src.oooonmyoji list-scripts
& $py -m src.oooonmyoji script-api
& $py -m src.oooonmyoji run-script 活动循环.py --check
& $py -m src.oooonmyoji --config config/config.json list-instances
```

`--check` 不会验证游戏画面或实际点击效果。需要验证识别分支时，请使用[截图回放](docs/python-sdk.md)。

## MCP

[客户端配置示例](docs/mcp-client-config.example.json) 使用本机 Python 进程。请按本机目录设置路径，并在批准写入前核对脚本内容。

## ROI 标注工具

使用独立的桌面工具获取当前 MuMu 画面、框选并命名区域：

```powershell
.\.venv\Scripts\python.exe -m src.oooonmyoji.tools.roi_editor `
  --config .\config\config.example.json `
  --instance mumu-0
```

连接 MuMu 时工具默认以 250 毫秒间隔实时刷新画面；工具栏中的“实时捕获”可以
暂停或恢复，刷新间隔也可以直接调整。需要只捕获一次时添加 `--no-live`，或将
间隔通过 `--interval-ms 500` 设置为 500 毫秒。拖动框选时实时捕获不会暂停，
临时框会在刷新后继续显示。

也可以直接打开已有截图，不连接设备：

```powershell
.\.venv\Scripts\python.exe -m src.oooonmyoji.tools.roi_editor `
  --image .\artifacts\manual-mumu-current.png
```

在“ROI 标注”模式下拖动鼠标即可新增运行时 ROI；切换到“截取区”模式后拖动
鼠标设置独立的截图裁剪区域。工具支持分别保存标注图、裁剪截取区和导出
`roi.json`；JSON 同时保存原图坐标与 `1920×1080` 参考坐标，`capture_rect` 与
`regions` 分开记录。默认输出目录为 `artifacts/roi-editor/`。

## 画面测试工具

桌面端顶部“工具”菜单中的“模拟器画面测试工具”会打开一个独立窗口，以实时
画面测试识别与点击参数，适合在调整模板、ROI 和坐标时反复验证。窗口左侧是
模拟器实时画面（可暂停、调整刷新间隔），右侧是测试面板：

- **模板匹配测试**：选择模板（从 `assets/templates/` 下拉或浏览项目文件）后
  自动对当前画面匹配（阈值、结果数、缩放搜索均可调），命中结果以绿色框显示
  置信度，并列出命中的图片/参考坐标。
- **测试 ROI 区域**：在“ROI 框选”模式下拖动鼠标框选区域，工具同时给出图片
  坐标与 `1920×1080` 参考坐标及中心点；勾选“匹配限 ROI”后，模板匹配会限制
  在该区域内，验证 ROI 是否覆盖目标。
- **测试点击位置**：切换到“点击测试”模式后单击画面选择位置，可设置按住时长
  并发送一次真实点击，验证坐标是否落在目标按钮上。
- “保存画面”可以把带匹配框、ROI 和点击标记的当前画面导出为 PNG。

画面比例与参考分辨率不一致时参考坐标不可用，匹配和点击仍按实际画面坐标
工作。画面由桌面端拉起的一个长驻 Python 流服务
（`src/oooonmyoji/tools/vision_stream.py`）经本地 IPC 推送；命令行直接调用它
可按相同协议调试：

```powershell
.\.venv\Scripts\python.exe -m src.oooonmyoji.tools.vision_stream `
  --config .\config\config.json --instance mumu-0 --max-frame-width 640
```

## 代码质量与 CI

开发依赖（不含 GPU 推理）安装一次即可获得 pytest、mypy 与 ruff：

```powershell
.\.venv\Scripts\python.exe -m pip install -r config/requirements/dev.txt
.\.venv\Scripts\python.exe -m pre-commit install
```

- `ruff check .`：Python 静态检查（配置见 `pyproject.toml`）。
- `python -m mypy src`：类型检查，启用了 `disallow_untyped_defs`。
- `python -m pytest -q`：单元测试。
- 桌面端在 `desktop/` 下运行 `npm run typecheck` 与 `npm test`。

`.github/workflows/ci.yml` 会在 push 和 PR 时自动执行以上检查。

## Windows 解压即用版

需要发给没有开发环境的用户时，在开发机的 `desktop/` 目录执行：

```powershell
npm run package:win
```

成品位于 `desktop/release/AutoFlowStudio-win-x64/`。发送时必须复制整个目录，
接收者解压后双击 `AutoFlow Studio.exe` 即可，不需要另装 Node.js 或 Python。
发布包使用通用配置且默认关闭 GPU OCR，不会带上开发机 `config/config.json` 中的
本地路径；接收者只需先启动 MuMu，无法自动发现时再按包内“使用说明”设置路径。

完整 OCR/Paddle 运行环境体积较大，目录通常超过 5 GB。当前可执行文件尚未进行
代码签名，Windows 首次启动可能显示“未知发布者”提示。

需要带安装向导、桌面快捷方式和卸载入口的安装版时执行：

```powershell
npm run package:win:installer
```

安装程序输出到 `desktop/release/installer/`。为了控制单文件安装包体积并兼容没有
NVIDIA 显卡的电脑，安装版默认使用 CPU OCR；便携版仍保留完整 GPU 运行库。

推荐对外发布“初始安装包 + GitHub Release 运行资源”：

```powershell
npm run package:win:initial
```

命令会在 `desktop/release/initial-installer/` 生成小型安装程序，并在
`desktop/release/runtime-assets/` 生成带 SHA-256 清单的 CPU 基础包与 NVIDIA GPU
分片资源。用户首次启动可选择 CPU 通用版或 GPU 加速版；没有兼容 NVIDIA 驱动时
GPU 选项会自动停用。两套资源可同时保存在用户数据目录，并可在“设置 → 运行 →
OCR 运行环境”中安装、切换或删除，升级主程序时不会重复下载。
