"""Project resources cannot escape through an existing directory link."""

import os
import subprocess

import pytest

from autoflow.project import ProjectPaths
from .test_autoflow_runner import setup_job


def test_template_directory_link_escape(tmp_path):
    root = tmp_path / 'local project'
    root.mkdir()
    config, _ = setup_job(root)
    paths = ProjectPaths.from_config(config)
    paths.assets.mkdir()
    link = paths.assets / 'templates'
    outside = tmp_path / 'other project'
    outside.mkdir()
    if os.name == 'nt':
        subprocess.run(['cmd.exe', '/d', '/c', 'mklink', '/J', str(link), str(outside)], check=True)
    else:
        link.symlink_to(outside, target_is_directory=True)
    assert link.resolve() == outside.resolve()
    with pytest.raises(ValueError, match='outside project root'):
        paths.resource('assets/templates/new.png')
    with pytest.raises(ValueError, match='outside project root'):
        _ = paths.templates
    assert paths.screens == root / 'assets' / 'screens'
    assert not list(outside.iterdir())