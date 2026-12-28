# AutoFlow 0.1.0：离线安装与脚本接口

发行名是 `autoflow-device-sdk`，导入名是 `autoflow`。不要安装公共索引中名称相近的包，也不要在同一进程中混用 `src.autoflow`。以下示例使用 Windows PowerShell 和 Python 3.12。基础包要求 Python 3.11 及以上，无第三方运行依赖。

## 从同级独立仓库构建

将 `autoflow-device-sdk` 与 `oooonmyoji` 放在同一父目录下。开发时在应用根目录运行 `.\.venv\Scripts\python.exe -m pip install --no-index --no-deps --no-build-isolation -e ..\autoflow-device-sdk`。桌面打包从同级仓库构建固定版本的 wheel，发布后无需源码仓库。以下为普通安装流程，会替换目标环境中的可编辑安装。

在仓库根目录执行。构建解释器须预装 pip 和 setuptools 77 或更高版本。先确认目标虚拟环境没有其他发行包提供 `autoflow`。安装工具会重新安装固定版本，不应对正在运行的工作进程执行。

```powershell
$build = (Resolve-Path .\.venv\Scripts\python.exe).Path
& $build -m venv .venv-demo
$python = (Resolve-Path .\.venv-demo\Scripts\python.exe).Path
& $build tests/tools/install_autoflow.py --python $python
& $python -m pip check
& $python -I -m autoflow --help
```

工具在临时副本中构建，不保留 wheel。要给另一台机器准备离线包，在构建机上单独执行：

```powershell
& $build -m pip wheel --no-index --no-deps --no-build-isolation -w .\wheelhouse ..\autoflow-device-sdk
& $python -m pip install --no-index --find-links .\wheelhouse -r config/requirements/autoflow.txt
```

版本清单含 `--no-index`，请与其他联网依赖分开安装。若使用独立源码目录，则在含 SDK 构建配置的目录执行 `python -m pip install --no-index --no-build-isolation -e .`，该环境也须已安装构建工具。

## 不连接设备的最小项目

新建一个空目录并进入，创建 `scripts/demo.py`：

```python
def run(game, *, rounds=1):
    for _ in range(rounds):
        game.click("confirm", random_offset=0, random_interval=(0.2, 0.2))
    return rounds
```

在项目根创建 `frames.json`：

```json
[{"confirm":[123,456]},{}]
```

```powershell
& $python -I -m autoflow list-scripts
& $python -I -m autoflow check demo.py
& $python -I -m autoflow replay demo.py --frames frames.json
```

预期 `output` 为 1，`taps` 为 `[[123,456]]`。第二帧表示按钮消失；只提供第一帧时，回放会保持最后画面，点击可能因画面未变化而失败。回放使用模拟输入，但仍会执行脚本中的普通 Python 代码，只能运行可信脚本。列表与检查不执行脚本顶层代码。

## 参数与任务

在同一项目根执行下面的 Python 示例：

```python
from pathlib import Path
from autoflow import read_script

script = read_script(Path.cwd(), "demo.py")
print(script.defaults)
print(script.inputs({"rounds": 2}))
```

`read_script` 返回脚本快照。`inputs` 合并默认值并校验类型，不会启动 Worker。CLI 的 `--root` 放在子命令前，脚本名相对于项目的 `scripts` 目录。

以下是实际设备接口说明，不属于上述离线示例。`devices` 默认只列配置；`devices --discover` 按配置发现实例。`run` 需要显式传入 `--instance`，多实例时重复该选项。`connect_device(config, instance_id)` 是独占设备上下文管理器，不要在持锁时再向同一设备提交任务。

```python
from pathlib import Path
from autoflow import Supervisor, load_config, read_script, submit


def launch(instance_ids):
    config = load_config(Path("config/config.json"))
    snapshot = read_script(config.root_dir, "demo.py")
    with Supervisor(config) as supervisor:
        handle = submit(supervisor, snapshot, instance_ids, {"rounds": 1})
        try:
            return handle.wait(60)
        except TimeoutError:
            handle.cancel()
            return handle.wait(15)
```

实际调用 `launch` 时放在 `if __name__ == "__main__":` 内以支持 Windows 派生进程。真实脚本要先提供目标定义，不能把模拟画面的命名坐标当成真实模板。`wait` 返回运行记录或分组记录，检查 `status`，不要把运行标识当作输出。等待超时不会自动取消；`cancel` 只发出请求。句柄由单个消费者等待，第二次等待也可能超时。

## 可选推理依赖

基础命名回放不需要模型。像素匹配使用 `vision`，目标检测使用 `yolo`。`ocr-cpu` 与 `ocr-gpu` 只选一个；已有 Paddle 后端时可选 `ocr`。建议分环境安装，避免多个 OpenCV 发行包争用 `cv2`。离线安装可选组前需另备匹配操作系统、解释器和显卡驱动的完整依赖轮包。接口签名检查不代表模型实测。

## 回退

升级前保留旧 wheel、固定版本清单和项目配置备份。停止调度器后，在目标环境用 `python -m pip install --no-index --find-links <旧轮包目录> --force-reinstall autoflow-device-sdk==0.1.0` 恢复基础版本，替换尖括号占位符。执行 `python -m pip check` 并重跑上方离线示例。还原包版本不会自动回退业务配置、运行记录或推理驱动。
