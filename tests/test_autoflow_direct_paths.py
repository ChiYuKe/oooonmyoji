from dataclasses import replace
from pathlib import Path

import pytest

from autoflow.project import ProjectPaths
from .test_autoflow_runner import setup_job


def test_both_constructors_anchor_paths_before_chdir(tmp_path, monkeypatch):
    root = tmp_path / 'project'
    root.mkdir()
    config, _ = setup_job(root)
    monkeypatch.chdir(tmp_path)
    config = replace(config, root_dir=Path('project'), config_path=Path('config/local.json'),
                     log_dir=Path('logs'), artifact_dir=tmp_path / 'external-output')
    direct = ProjectPaths(config.root_dir, config.config_path, config.log_dir, config.artifact_dir)
    loaded = ProjectPaths.from_config(config)
    monkeypatch.chdir(root)
    assert direct == loaded
    assert direct.root == root.resolve()
    assert direct.config == root / 'config/local.json'
    assert direct.logs == root / 'logs'
    assert direct.artifacts == tmp_path / 'external-output'
    assert direct.templates == root / 'assets/templates'
    with pytest.raises(ValueError):
        direct.resource('../outside')