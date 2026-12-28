from dataclasses import replace
from pathlib import Path

import pytest

from autoflow.project import ProjectPaths
from .test_autoflow_runner import setup_job


def test_paths_follow_config_not_process_directory(tmp_path, monkeypatch):
    root = tmp_path / 'project'
    root.mkdir()
    config, _ = setup_job(root)
    config = replace(config, log_dir=Path('custom-logs'), artifact_dir=tmp_path / 'shared-output')
    paths = ProjectPaths.from_config(config)
    monkeypatch.chdir(tmp_path)
    assert paths.scripts == root / 'scripts'
    assert paths.assets == root / 'assets'
    assert paths.screens == paths.assets / 'screens'
    assert paths.templates == paths.assets / 'templates'
    assert paths.logs == root / 'custom-logs'
    assert paths.config == config.config_path
    assert paths.artifacts == config.artifact_dir
    assert not paths.logs.exists() and not paths.artifacts.exists()
    for invalid in ('../outside', 'assets/../scripts', tmp_path / 'outside', root / 'scripts'):
        with pytest.raises(ValueError):
            paths.resource(invalid)