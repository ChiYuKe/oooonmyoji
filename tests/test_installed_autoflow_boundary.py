"""Check distribution ownership in a clean interpreter, independent of pytest paths."""

from pathlib import Path
import subprocess


def test_installed_autoflow_identity(tmp_path, sdk_wheel_python):
    repo = Path(__file__).resolve().parents[1]
    probe = '''
import sys
from pathlib import Path
from importlib import metadata
import autoflow
from autoflow.runtime.runner import TaskRunner
from autoflow.runtime.scripts import ScriptJob
from autoflow.exceptions import ConfigError
origin = Path(autoflow.__file__).resolve()
dist = metadata.distribution('autoflow-device-sdk')
assert origin == Path(dist.locate_file('autoflow/__init__.py')).resolve()
assert origin.is_relative_to(Path(sys.prefix).resolve())
assert autoflow.Script is sys.modules['autoflow.runtime.scripts'].Script
assert autoflow.Supervisor is sys.modules['autoflow.runtime.supervisor'].Supervisor
assert not any(k.startswith(('src.autoflow', 'src.oooonmyoji')) for k in sys.modules)
'''
    subprocess.run([sdk_wheel_python, '-I', '-c', probe, str(repo)], cwd=tmp_path, check=True, timeout=20)
