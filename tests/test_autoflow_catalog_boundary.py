import os
import subprocess
from types import SimpleNamespace

import pytest

from autoflow.exceptions import VisionError
from autoflow.sdk.vision import Vision


def test_catalog_rejects_external_directory_link(tmp_path):
    root = tmp_path / 'project'
    assets = root / 'assets'
    assets.mkdir(parents=True)
    other = tmp_path / 'external'
    other.mkdir()
    (other / 'demo.json').write_text('{}', encoding='utf8')
    link = assets / 'screens'
    if os.name == 'nt':
        subprocess.run(['cmd.exe', '/d', '/c', 'mklink', '/J', str(link), str(other)], check=True)
    else:
        link.symlink_to(other, target_is_directory=True)
    vision = Vision(SimpleNamespace(template_root=root), lambda: None)
    with pytest.raises(VisionError, match='catalog outside project'):
        vision.load('demo')
