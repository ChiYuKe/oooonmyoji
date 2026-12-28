# AutoFlow 离线点击示例

先安装 autoflow-device-sdk 0.1.0，再进入本目录。示例仅使用模拟画面，不需要设备配置、游戏素材或推理库。

```powershell
python -I -m autoflow list-scripts
python -I -m autoflow check demo.py
python -I -m autoflow replay demo.py --frames frames.json
```

预期返回值为 1，点击记录为 `[[123,456]]`。第二帧中按钮消失，表示点击生效。回放只模拟设备操作，不隔离脚本本身的 Python 代码，请仅执行可信脚本。
