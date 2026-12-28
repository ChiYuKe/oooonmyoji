from pathlib import Path

from autoflow.defaults import DEFAULT_REFERENCE
from autoflow.runtime.scripts import Script
from autoflow.sdk.testing import Replay


def test_snapshot_and_replay_share_defaults_and_support_overrides(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    project = tmp_path / 'example'
    project.mkdir()
    args = (project / 'main.py', b'', 'sample', {}, 'sample')
    replay = Replay([{}], root=Path('example'))
    monkeypatch.chdir(project)
    assert replay.device.template_root == project.resolve()
    assert Script(*args).resolution == replay.device.reference == DEFAULT_REFERENCE == (1920, 1080)
    custom = Script(*args, resolution=(800, 450))
    assert Replay([{}], reference=custom.resolution).device.reference == (800, 450)
