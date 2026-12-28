from pathlib import Path
import json
import cv2
import numpy as np
from src.oooonmyoji.devices.protocol import DeviceFrame

ROOT = Path(__file__).resolve().parents[1]


class ReplayDevice:
    def __init__(self):
        self.catalog = json.loads((ROOT / "assets/screens/party.json").read_text(encoding="utf-8-sig"))
        self.frames = []
        self.clicks = []
        self.transient = set()

    def frame(self, *keys):
        pixels = np.zeros((1080, 1920, 3), dtype=np.uint8)
        for key in keys:
            screen = self.catalog.get(key)
            x, y, w, h = screen["roi"]
            path = ROOT / (screen.get("template") or screen["templates"][0])
            tile = cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
            th, tw = tile.shape[:2]
            assert tw <= w and th <= h
            pixels[y : y + th, x : x + tw] = tile
        self.frames.append(DeviceFrame(1920, 1080, pixels))
        if keys == ("battle",):
            self.transient.add(id(self.frames[-1]))

    def capture(self):
        return self.frames.pop(0) if id(self.frames[0]) in self.transient else self.frames[0]

    def tap(self, x, y, hold_ms):
        self.clicks.append((x, y))
        self.frames.pop(0)


def _write_config(path: Path, *, serial: str = "not-connected") -> Path:
    (path / "config").mkdir()
    config_path = path / "config" / "config.json"
    config_path.write_text(json.dumps({
        "schema_version": 2,
        "timezone": "Asia/Shanghai",
        "instances": [{"id": "fake", "backend": "adb", "adb_serial": serial}],
        "ocr": {"enabled": False},
        "retry": {"connection_attempts": 1, "capture_attempts": 1, "ocr_attempts": 1, "task_attempts": 1},
        "log_dir": "logs",
        "artifact_dir": "artifacts",
    }), encoding="utf-8")
    return config_path
