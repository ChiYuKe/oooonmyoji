"""Run with python -m tests.benchmark_python_sdk. No emulator, OCR model or user scripts."""

from __future__ import annotations

import json
import statistics
import subprocess
import sys
import tempfile
from pathlib import Path
from time import perf_counter
from typing import Callable

import cv2
import numpy as np

from src.oooonmyoji.devices.protocol import DeviceFrame
from src.oooonmyoji.runtime.scripts import parse_script
from src.oooonmyoji.sdk import Game, Image
from src.oooonmyoji.sdk.testing import Replay


def measure(call: Callable[[], object], count: int) -> dict[str, float]:
    call()
    samples = []
    for _ in range(count):
        start = perf_counter()
        call()
        samples.append((perf_counter() - start) * 1000)
    samples.sort()
    return {"samples": count, "median_ms": round(statistics.median(samples), 6),
            "p95_ms": round(samples[(95 * count - 1) // 100], 6)}


def main() -> None:
    project = Path(__file__).resolve().parents[1]
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        pixels = np.random.default_rng(42).integers(0, 256, (1080, 1920, 3), dtype=np.uint8)
        (root / "tile.png").write_bytes(cv2.imencode(".png", pixels[200:230, 300:340])[1].tobytes())
        replay = Replay([DeviceFrame(1920, 1080, pixels)], root=root)
        target = Image("tile.png", roi=(220, 120, 240, 180))

        def match() -> None:
            # Create a fresh Frame for each match, bypassing Replay's held-frame cache.
            hit = Game._capture(replay).find(target)
            assert hit and (hit.x, hit.y) == (320, 215)

        frame = replay.frame()
        match()
        assert frame.find(target)
        result = {
            "parse": measure(lambda: parse_script(root / "probe.py", b"def run(game, n=3): return n"), 500),
            "match_roi": measure(match, 100),
            "same_frame_lookup": measure(lambda: frame.find(target), 2000),
            "simulated_tap": measure(lambda: replay.tap(320, 215), 500),
            "cli_sdk": measure(lambda: subprocess.run(
                [sys.executable, "-m", "src.oooonmyoji", "script-api"],
                cwd=project, stdout=subprocess.DEVNULL, check=True), 10),
        }
        print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
