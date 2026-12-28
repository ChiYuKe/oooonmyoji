from pathlib import Path
import shutil
import subprocess
import sys

import autoflow
from autoflow.sdk.testing import Replay
from src.oooonmyoji.sdk.testing import Replay as LegacyReplay
from src.oooonmyoji.vision.ocr import OcrResult
from autoflow.vision.ocr import OcrResult as PortableResult


def test_legacy_replay_contract() -> None:
    assert issubclass(LegacyReplay, Replay)
    assert OcrResult is PortableResult


def test_replay_without_host(tmp_path: Path) -> None:
    shutil.copytree(Path(autoflow.__file__).parent, tmp_path / 'autoflow', ignore=shutil.ignore_patterns('__pycache__'))
    code = """
import sys
sys.path.insert(0, '.')
from autoflow import CancelledError, DeviceFrame
from autoflow.sdk.testing import Replay
from autoflow.vision.ocr import OcrResult
hit = OcrResult('start', 1.0, ((2,2),(8,2),(8,6),(2,6)))
game = Replay([{}, {'play': (20, 30)}], reference=(800, 600), ocr=[[hit]])
assert game.wait('play').x == 20 and game.elapsed == 0.2
game.click_text('start', random_offset=0, random_interval=(0,0))
assert game.taps == [(5,4)]
game.swipe(0,0,799,599)
assert game.swipes == [(0,0,799,599,500)]
game.cancel()
try: game.frame()
except CancelledError: pass
else: raise AssertionError('cancel ignored')
other = Replay([DeviceFrame(400,300,b'')], reference=(800,600))
other.device.observe()
assert other.device.mapper.point(400,300) == (200,150)
assert not any('oooonmyoji' in key for key in sys.modules)
"""
    subprocess.run([sys.executable, '-I', '-S', '-c', code], cwd=tmp_path, check=True, timeout=15)
