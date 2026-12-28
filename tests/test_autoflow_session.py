import shutil
import subprocess
import sys
from pathlib import Path

import autoflow


def test_session_without_game(tmp_path: Path) -> None:
    shutil.copytree(Path(autoflow.__file__).parent, tmp_path / 'autoflow', ignore=shutil.ignore_patterns('__pycache__'))
    code = """
import sys
from unittest.mock import Mock
from pathlib import Path
sys.path.insert(0, '.')
from autoflow import CoordinateMapper, DeviceFrame, Game, CancelledError
from autoflow.runtime.session import DeviceSession
from autoflow.exceptions import DeviceCaptureError
from autoflow.vision.template import TemplateMatcher
mapper = CoordinateMapper(800, 600, 400, 300)
device = Mock()
device.capture.side_effect = [DeviceCaptureError('retry'), DeviceFrame(400,300,b'payload','png')]
session = DeviceSession(device=device, mapper=mapper, template_matcher=TemplateMatcher(mapper),
    ocr_engine=None, artifact_dir=Path('output'), template_root=Path('project'), logger=Mock(), retry_base_delay=0)
game = Game(session)
assert game.save_frame('sub/frame.png').read_bytes() == b'payload'
assert device.capture.call_count == 2
assert game.root == Path('project').resolve()
game.tap(400,300,random_offset=0,random_interval=(0,0))
device.tap.assert_called_once_with(200,150,hold_ms=0)
for operation in [lambda: game.save_frame('../escape.png'), lambda: session.find_template('../escape.png'),
                  lambda: game.save_frame(str(Path('escape.png').resolve()))]:
    try: operation()
    except ValueError: pass
    else: raise AssertionError('path outside project accepted')
assert not Path('escape.png').exists()
session.cancel_event.set()
try: session.tap(1,2)
except CancelledError: pass
else: raise AssertionError('cancel ignored')
assert device.tap.call_count == 1
"""
    subprocess.run([sys.executable, '-I', '-S', '-c', code], cwd=tmp_path, check=True, timeout=15)
