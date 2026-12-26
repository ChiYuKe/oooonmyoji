# Python 框架的调试与离线回放

## 桌面工作台

启动桌面端后打开「Python 脚本」。新建入口后，输入 game. 查看补全。Ctrl+Enter 检查编辑器里的源码并刷新参数，Ctrl+S 保存并检查。草稿缓存在当前电脑，切换文件后可以恢复。如果外部编辑器改过磁盘文件，请用「另存为」保留草稿，或用「重新载入」放弃草稿。

运行或回放前先保存。点击「截图回放」选择 PNG 目录，或按需要的顺序勾选实例并点击「运行」。调试输出中的行号可跳到当前入口文件对应位置。外部模块的步骤显示文件路径和行号。入口用保存时的哈希校验。整数参数范围为 ±9007199254740991，更大的标识符请用字符串。

## 共用模块和错误定位

共用函数可以放在 scripts/_common.py，用 from scripts._common import 等待 或 from ._common import 等待 导入。下划线开头的文件不列为入口。检查不会执行脚本，也不验证所有依赖能否成功导入。

运行或回放时递归读取静态导入的 scripts 包源码。同一批设备共用这份快照，每次执行结束恢复模块缓存。动态名称导入的本地模块仍按首次导入时的磁盘内容加载。第三方包使用 Python 默认缓存。

单实例记录包含 script、source_hash、output 和 details.module_hashes。出错时先看 error_location 的文件、行号和函数，再看 failed_step 和 error。多实例记录按所选实例顺序保存子任务结果。

## AI 与编辑器

使用下面的命令查询当前安装版本的函数签名和默认参数。桌面编辑器的 game. 补全直接读取相同信息。命令行可通过标准输入传入 UTF-8 草稿。

    .venv/Scripts/python.exe -m src.oooonmyoji script-api
    .venv/Scripts/python.exe -m src.oooonmyoji list-scripts --with-api
    .venv/Scripts/python.exe -m src.oooonmyoji inspect-script 示例.py

[MCP 客户端配置](mcp-client-config.example.json) 使用独立的 Python 编写服务。安装 requirements-mcp.txt 中的依赖，把示例的项目路径换成本机路径。服务提供五个工具。

| 工具 | 用途 |
| --- | --- |
| get_script_sdk | 查询本机 Game、Frame、Image 和 Match 签名 |
| list_python_scripts | 列出可用入口、参数类型及错误 |
| read_python_script | 读取源代码和 hash，允许打开语法错误的文件 |
| check_python_script | 不执行代码，检查草稿和可选参数 |
| save_python_script | 校验后写入。新建省略 expected_hash，覆盖时提供上次读取的 hash |

默认读写需要本机审批。发生冲突时先重读代码再合并。请勿用旧哈希反复保存。服务不会启动模拟器或执行脚本。请在桌面工作台回放确认，再选择设备运行。

## 先选一种检查方式

| 目的 | 入口 | 执行 Python 代码 | 需要设备 |
| --- | --- | --- | --- |
| 检查入口签名、参数名和类型 | `run-script 文件名.py --check` | 否 | 否 |
| 验证分支顺序、超时、取消、点击位置 | `from src.oooonmyoji.sdk.testing import Replay` | 是 | 否 |
| 用已保存的截图验证模板命中和点击 | `run-script 文件名.py --replay 截图目录` | 是 | 否 |
| 验证实际设备的响应和延迟 | `run-script 文件名.py --instance 实例ID` | 是 | 是 |

离线回放把 SDK 的设备接口换成模拟设备。它会执行本地 Python 代码和导入的模块，直接使用其他库的文件、网络或设备调用仍有效。请只运行可信文件。回放时不要用真实设备 API 绕过 SDK。

## 不准备截图也可以验证控制流

```python
from src.oooonmyoji.sdk.testing import Replay

game = Replay([
    {"弹窗": (10, 20), "确定": (100, 200)},
    {"确定": (120, 230)},
    {"完成": (400, 300)},
])
remove = game.on_screen("弹窗", lambda hit: game.tap(hit.x, hit.y), limit=2)

with game.step("提交", timeout=5):
    game.click("确定", until="完成")

assert game.taps == [(10, 20), (120, 230)]
assert game.device.captures == 3
remove()
```

每次采集使用下一项。字典的键可以是画面库名称或 `Image` 对象，值是 1920 × 1080 参考分辨率下的中心坐标。最后一帧会保持，便于验证卡住的画面。调用 `game.sleep()` 只推进虚拟时间，标准库的 `time.sleep()` 仍会实际等待。

可以直接将 `Replay` 传给普通 Python 函数的 `game` 参数。多实例测试可为各角色分别构造 `Replay(frames, index=0, count=2)` 和 `Replay(frames, index=1, count=2)`。两条时间线互相独立。

## 用真实图片检查识别

在项目根目录运行以下命令，替换文件名及截图目录。

```powershell
.venv/Scripts/python.exe -m src.oooonmyoji run-script 示例.py --replay .\frames
```

- 目录只读取直接子级的 PNG，按文件名排序。建议使用 `0001.png`、`0002.png` 等等。所有图片须保持相同分辨率。
- 每次获取新画面消耗一张图片。对同一帧多次调用 `find` 不会前进。一次 `click` 可能包含定位、点击后复核、确认下一画面等多次采集。
- 图片走实际 OpenCV 模板匹配。回放模式下点击只记录坐标，不改变后续图片顺序。CLI 回放未接入真实 OCR，单元测试可通过 `Replay(frames, ocr=[[result1], [result2]])` 传入每次 OCR 的 `OcrResult` 列表。
- 输出包含点击顺序、步骤、运行结果或错误。虚拟耗时不代表设备帧率或端到端性能。调用 `save_frame` 在回放中仅存入 `game.saved`。

## 弹窗与超时

`game.on_screen(target, handler, priority=0, limit=3)` 只在当前实例生效。数值较大的优先级先执行，同级按注册顺序判断。每帧只处理一个命中，执行回调后重新截图。回调可以再次调用 SDK，运行期间不会递归触发弹窗处理。返回的函数用于移除该规则。

回调用 `game.tap(hit.x, hit.y)` 可以直接点击当前命中，用 `game.click(hit.target)` 可以重新定位并确认消失。规则只在观察画面时检查。纯等待、裸坐标点击和独立 Python 计算不会在后台触发规则。

| 异常 | 触发条件 |
| --- | --- |
| `ScreenTimeout` | 等待目标或验证点击超过预算 |
| `RecoveryError` | 取得一次可用画面之前，同一弹窗已达到处理上限并再次命中 |
| `ScriptTimeoutError` | 脚本或嵌套步骤到达最早的截止时间 |
| `CancelledError` | 在 SDK 检查点收到取消请求 |

`game.step` 会记录步骤路径和耗时。异常经过步骤边界时，运行器会尝试定位到项目 `scripts/` 目录下的文件名、函数和行号。取消和超时依赖协作式检查，长计算循环中应调用 `game.check()`，外部阻塞调用请自行设置超时。

运行框架回归测试可用 `.venv/Scripts/python.exe -m pytest tests/test_sdk_replay.py tests/test_native_scripts.py`。
