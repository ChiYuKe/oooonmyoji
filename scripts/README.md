# Python 脚本编写指南

新任务直接在本目录创建一个 `.py` 文件。可以从 [活动循环.py](活动循环.py) 开始。复用代码放在下划线开头的模块中，参考 [_party.py](_party.py)。不需要注册表、图节点或自定义语法。

## 最小实例

```python
"""检查队伍房间，返回当前是否在房间里。"""
from src.oooonmyoji.sdk import Game


def run(game: Game, 等待秒数: int = 5) -> bool:
    game.load("party")
    with game.step("检查房间", timeout=等待秒数 + 2):
        game.wait("room", timeout=等待秒数)
        return True
```

等待超时会抛出 `ScreenTimeout` 并记录失败。若只需判断当前帧，用 `return game.visible("room")`。

- 顶层声明一个普通函数 `run(game, ...)`。首个参数固定为 `game`，其余参数直接写字符串、整数、小数或布尔常量默认值。默认值决定界面的输入类型。参数名会原样显示。
- 文件或函数的文档字符串会出现在脚本列表中。返回值应可序列化为 JSON。失败请抛异常，返回 `False` 只会记录一个正常结果。
- 加载列表和 `--check` 只检查 Python 语法、入口及参数。它们不会运行顶层代码、加载模型、验证模板内容或连接设备。
- 启动会执行完整的本地 Python 代码，包含顶层语句和导入的模块。只运行你信任的脚本。建议把所有设备操作写在函数内。
- 每个实例有独立进程，使用同步函数即可。实例按选择顺序编号，`game.index` 从零开始，`game.count` 为实例数量。任一实例失败时，调度器请求停止同组其他实例。

## 启动

在桌面端「脚本概览」点击「运行 Python 脚本」，选好脚本，按顺序勾选实例。御魂和觉醒的第一个实例是队长，单开时可指定角色。御魂多开时，队长先选好层数，队员停在庭院或探索地图。两个昵称都留空时，脚本按本次队员的头像和昵称图像匹配好友列表，需提前互加好友且目标在列表可见区域。匹配不唯一时手动邀请，也可以先组好队再启动。手填昵称补邀需要启用 OCR 并填全队友昵称。觉醒留空时手动组队。

也可以在项目根目录使用 PowerShell。下面最后一条命令会实际操作设备。

```powershell
.venv/Scripts/python.exe -m src.oooonmyoji.cli list-scripts
.venv/Scripts/python.exe -m src.oooonmyoji.cli run-script 御魂.py --check --set 轮数=3
.venv/Scripts/python.exe -m src.oooonmyoji.cli run-script 御魂.py --instance mumu-3 --instance mumu-2 --set 轮数=3
```

## 常用接口

| 写法 | 用途 |
| --- | --- |
| `game.load("party")` | 载入 [共享画面库](../assets/screens/party.json)，按键名引用模板 |
| `Image("assets/templates/task_1-template.png", (1539, 785, 381, 295), 0.85)` | 在脚本里直接定义图片、区域和阈值，需从 SDK 导入 Image |
| `frame = game.frame()` | 截一次图。多次调用 `frame.find(目标)` 复用该帧和匹配结果 |
| `frame.first("reinvite", "room")` | 同帧按参数顺序返回第一个命中，未命中返回 None |
| `game.wait("ready", "battle", timeout=30)` | 等任一目标，返回含 target、x、y、confidence 的 Match |
| `game.click("challenge", until="battle", timeout=20)` | 重新定位后点击，确认后续画面。按钮已消失但后续画面未出现时不重放点击 |
| `game.click("checkbox", optional=True)` | 当前画面没有目标时跳过 |
| `game.click("souls_reward", page=True)` | 翻页后短暂等待，下一轮重新观察 |
| `game.text(昵称, 区域, timeout=4)` | 唯一完整 OCR 命中时返回参考坐标，否则返回 None |
| `game.tap(x, y)` | 按 1920 × 1080 参考坐标点击。坐标、图片、文字点击默认各轴随机偏移 ±8 像素，点击前随机等待 0.2～0.6 秒。 |
| `game.sleep(0.5)` | 可取消的等待 |
| `with game.step("结算", timeout=150):` | 限定整个阶段时间并写入日志 |

## 给脚本作者和 AI 的约定

1. 将任务主流程写在 `run`，共享操作提取为有业务名称的函数。遇到新画面先查共享库和现有图片，不猜模板路径或坐标。
2. 一次决策使用同一帧。点击后必须重新观察。弹窗优先于底下的房间或入口。只在明确知道目标已出现时才使用坐标点击。
3. 每个可能反复等待的阶段都设超时。SDK 的取消和超时在调用边界检查。纯 Python 长循环应主动调用 `game.check()`，避免长时间阻塞调用。
4. 挑战前清理残留，确认本场结算后才计数。不要捕获所有异常然后盲目重试。
5. 先执行 `--check`。调用路径、模拟画面、取消及多开测试见 [test_native_scripts.py](../tests/test_native_scripts.py)。真机验证前先用单轮和明确的实例列表。
