# AutoFlow 核心库与应用边界

通用能力由同级仓库 `autoflow-device-sdk` 提供，安装方式见[安装与 API](autoflow-install-and-api.md)。脚本直接使用 `from autoflow import Game, Image, ScreenTimeout, sync`。旧的转发模块已移除，仓库外的自定义脚本需先迁移再执行。

## 独立使用

只把 `../autoflow-device-sdk/autoflow` 目录复制到空项目根目录，在该项目内使用 Python 3.12 运行以下代码，无需模拟器或游戏数据：

```python
from autoflow import CoordinateMapper

mapper = CoordinateMapper(800, 600, 400, 300)
assert mapper.point(120, 60) == (60, 30)
```

`Game(context)` 由调用方提供运行上下文。初始化需要 `template_root`，操作按需使用 `mapper`、`check_cancelled()`、`capture()`、`tap()` 等；设备后端不是完整上下文。模板匹配需 OpenCV 和 NumPy。`game.load("menu")` 从项目根的 `assets/screens/menu.json` 读取命名模板，`game.wait("play")` 使用模板键，直接指定路径请用 `game.wait(Image("assets/play.png"))`。

## 旧脚本迁移

以下旧路径均相对于 `src.oooonmyoji`：

| 旧入口 | 现在从哪里导入 |
| --- | --- |
| `sdk` 的脚本类型、`sdk.barrier` 的 `sync` | `autoflow` |
| `devices.adb`、`devices.mumu`、`runtime.scripts`、`config.model`、`exceptions` 等通用模块 | 改用 `autoflow` 下同名模块 |
| `vision.ocr` | `autoflow.vision.paddle` |
| `vision.image` 的读图、裁剪和写图 | `autoflow.vision.image` 的 `frame_to_bgr`、`crop_frame` 和 `autoflow.vision.storage` 的 `write_frame` |

旧版可视化步骤可在编辑器中打开，修改步骤并保存后使用新导入。手写脚本请手动修改；不要全局替换宿主包名。应用仍负责配置覆盖、脚本编写辅助、带 CPU OCR 的回放、预览、奖励统计、任务级检测器缓存及进程入口。

## 回归

从仓库根运行 `python -m pytest tests/test_autoflow_portable.py -q` 检查类型兼容和隔离导入。隔离用例仅复制核心库，禁用第三方包，使用模拟匹配和点击；不是实机或真实图像识别验收。
