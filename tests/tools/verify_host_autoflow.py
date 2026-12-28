"""Check a migrated host against the installed distribution, without opening devices."""

from importlib.metadata import distribution
from pathlib import Path
import json
import subprocess
import sys


def check_provider(root: Path, dist, origin: Path) -> None:
    direct = json.loads(dist.read_text('direct_url.json') or '{}')
    if direct.get('dir_info', {}).get('editable'):
        from urllib.parse import urlsplit
        from urllib.request import url2pathname
        url = urlsplit(direct['url'])
        sdk = (root.parent / 'autoflow-device-sdk').resolve()
        if url.scheme == 'file' and not url.netloc and Path(url2pathname(url.path)).resolve() == sdk and origin == sdk / 'autoflow/__init__.py':
            return
    elif origin.is_relative_to(Path(sys.prefix).resolve()) and origin == Path(dist.locate_file('autoflow/__init__.py')).resolve():
        return
    raise RuntimeError(f'Unexpected SDK provider: {origin}')


def verify(root: Path) -> None:
    sys.path.insert(0, str(root))
    from src.oooonmyoji.runtime.runner import TaskRunner
    from src.oooonmyoji.runtime.scripts import ScriptJob
    from src.oooonmyoji.exceptions import ConfigError

    if any(key == 'src.autoflow' or key.startswith('src.autoflow.') for key in sys.modules):
        raise RuntimeError('Host still uses the legacy SDK namespace')
    import autoflow
    from autoflow.runtime import runner, scripts
    from autoflow import exceptions

    dist = distribution('autoflow-device-sdk')
    check_provider(root, dist, Path(autoflow.__file__).resolve())
    if not issubclass(TaskRunner, runner.TaskRunner) or ScriptJob is not scripts.ScriptJob or ConfigError is not exceptions.ConfigError:
        raise RuntimeError('Host and SDK use different runtime types')
    for stem in ('活动循环', '御魂', '觉醒', '结界突破', '寮突破'):
        name = stem + '.py'
        raw = subprocess.check_output([sys.executable, '-X', 'utf8', '-m', 'src.oooonmyoji', 'run-script', name, '--check'], cwd=root, timeout=30)
        data = json.loads(raw.decode('utf8'))
        if data['script'] != name or data['inputs'] != autoflow.read_script(root, name).inputs({}):
            raise RuntimeError(f'Input mismatch: {name}')
    print('Host checks passed:', dist.version, '5 scripts')


if __name__ == '__main__':
    verify(Path(__file__).resolve().parents[2])
