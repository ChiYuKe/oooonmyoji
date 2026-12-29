"""Check host bindings and run a standalone SDK without game files or site packages."""

import shutil
import subprocess
import sys
from pathlib import Path

import autoflow
from autoflow.exceptions import ConfigError
from src.oooonmyoji.config import loader
from src.oooonmyoji.runtime import session
from src.oooonmyoji.sdk import authoring


def test_host_sdk_types() -> None:
    for name in ('Game', 'Frame', 'Image', 'Match'):
        assert getattr(authoring, name) is getattr(autoflow, name)
    assert session.DeviceFrame is autoflow.DeviceFrame
    assert loader.ConfigError is ConfigError


def test_standalone_sdk(tmp_path: Path) -> None:
    shutil.copytree(Path(autoflow.__file__).parent, tmp_path / "autoflow", ignore=shutil.ignore_patterns("__pycache__"))
    code = """
import sys
sys.path.insert(0, '.')
from autoflow import CoordinateMapper, Game, Image, Frame, Match
from autoflow.exceptions import ConfigError

class Context:
    template_root = '.'
    mapper = CoordinateMapper(800, 600, 400, 300)
    def check_cancelled(self): pass
    def tap(self, x, y): self.result = self.mapper.point(x, y)

ctx = Context()
game = Game(ctx)
target = Image('play.png')
game._capture = lambda: Frame(lambda item: Match(item, 120, 60, 1.0))
hit = game.wait(target, timeout=0)
game.tap(hit.x, hit.y, random_offset=0, random_interval=(0, 0))
assert ctx.result == (60, 30)
try:
    ctx.mapper.point(800, 0)
except ConfigError:
    pass
else:
    raise AssertionError('out of range point accepted')
assert not any('oooonmyoji' in key for key in sys.modules)
"""
    subprocess.run([sys.executable, "-I", "-S", "-c", code], cwd=tmp_path, check=True, timeout=15)
