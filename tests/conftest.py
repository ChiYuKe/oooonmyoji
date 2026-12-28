"""Keep wheel ownership probes separate from the editable development SDK."""

import json
import os
import subprocess
import sys
from importlib.metadata import distribution
from pathlib import Path

import pytest


@pytest.fixture(scope='session')
def sdk_wheel_python(tmp_path_factory):
    dist = distribution('autoflow-device-sdk')
    direct = json.loads(dist.read_text('direct_url.json') or '{}')
    if not direct.get('dir_info', {}).get('editable'):
        return sys.executable
    import autoflow
    repo = Path(__file__).resolve().parents[1]
    assert Path(autoflow.__file__).resolve() == repo.parent / 'autoflow-device-sdk/autoflow/__init__.py'
    env = tmp_path_factory.mktemp('sdk-wheel')
    subprocess.run([sys.executable, '-I', '-m', 'venv', env], check=True, timeout=90)
    python = env / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    subprocess.run([sys.executable, '-I', repo / 'tests/tools/install_autoflow.py', '--python', python],
                   check=True, timeout=90)
    return python
