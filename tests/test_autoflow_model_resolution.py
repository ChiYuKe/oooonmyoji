from pathlib import Path

import pytest

from autoflow.exceptions import VisionError
from autoflow.project import ProjectPaths
from autoflow.vision.yolo import resolve_model


def test_project_model_paths_and_legacy_locations(tmp_path, monkeypatch):
    paths = ProjectPaths(tmp_path / 'local', Path('config.json'), Path('logs'), Path('artifacts'))
    paths.models.mkdir(parents=True)
    monkeypatch.chdir(tmp_path)
    expected = paths.model_file('example.pt')
    assert resolve_model(paths.root, 'models/example.pt') == expected
    assert resolve_model(paths.root, str(expected)) == expected
    assert not expected.exists()
    for relative in ('example.pt', 'weights/example.pt', 'assets/models/example.pt', 'models/example.onnx'):
        assert resolve_model(paths.root, relative) == paths.root / relative
    for outside in ('../other.pt', str(tmp_path / 'other.pt')):
        with pytest.raises(VisionError):
            resolve_model(paths.root, outside)


def test_host_uses_portable_model_resolver(tmp_path):
    from unittest.mock import Mock, patch
    from src.oooonmyoji.runtime.session import DeviceSession

    session = Mock(template_root=tmp_path)
    with patch('autoflow.vision.yolo.resolve_model', wraps=resolve_model) as resolver:
        with pytest.raises(VisionError):
            DeviceSession.detect_objects(session, '../outside.pt')
        resolver.assert_called_once_with(tmp_path, '../outside.pt')
    session.capture.assert_not_called()
