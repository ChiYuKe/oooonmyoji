# AutoFlow 核心库：仓库内迁移

当前从仓库根运行，使用 `from src.autoflow import Game, Image`。已有脚本可以继续使用 `src.oooonmyoji.sdk`，两者引用同一批类。不要在一个进程内同时加载 `src.autoflow` 和顶层 `autoflow`，否则会得到两套类型。现在还没有单独的安装包。

## 独立使用

只把 `../autoflow-device-sdk/autoflow` 目录复制到空项目根目录，在该项目内使用 Python 3.12 运行以下代码，无需模拟器或游戏数据：

```python
from autoflow import CoordinateMapper

mapper = CoordinateMapper(800, 600, 400, 300)
assert mapper.point(120, 60) == (60, 30)
```

`Game(context)` 由调用方提供运行上下文。初始化需要 `template_root`，操作按需使用 `mapper`、`check_cancelled()`、`capture()`、`tap()` 等；设备后端不是完整上下文。模板匹配需 OpenCV 和 NumPy。`game.load("menu")` 从项目根的 `assets/screens/menu.json` 读取命名模板，`game.wait("play")` 使用模板键，直接指定路径请用 `game.wait(Image("assets/play.png"))`。

## 依赖方向与顺序

1. 已迁移：通用异常、设备协议、坐标、帧转换和裁剪、模板匹配、单实例 Game。库内只用相对导入，不依赖具体游戏。原路径负责兼容导出。写图仍依赖 MuMu 的 PNG 编码器，暂留原项目。
2. 下一批：抽取上下文契约，分离模拟设备与依赖 OCR 的截图回放；将素材、脚本及产物路径集中由项目注入。保留当前默认布局和路径边界检查。
3. 设备工厂依赖配置和实例锁，先拆通用配置与命名，再迁移 ADB、MuMu；视觉层分开 OCR、YOLO 与百鬼夜行业务。
4. 编写辅助依赖运行时的脚本解析，运行时又依赖 SDK。先分离签名解析，再迁移调度和多进程执行。CLI、MCP、桌面端留作宿主适配，御魂、式神和业务素材不进入通用库。
5. 最后单独构建 wheel，在干净环境中复测安装、脚本加载和桌面打包，再考虑独立仓库。

## 回归

从仓库根运行 `python -m pytest tests/test_autoflow_portable.py -q` 检查类型兼容和隔离导入。隔离用例仅复制核心库，禁用第三方包，使用模拟匹配和点击；不是实机或真实图像识别验收。
