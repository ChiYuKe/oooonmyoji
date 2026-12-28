"""Verify that a standalone source tree can run a pair of spawned workers."""

from pathlib import Path
import shutil
import subprocess
import sys


PROBE = '''
import sys
from pathlib import Path
from dataclasses import replace
from functools import partial
from unittest.mock import Mock
import importlib
import pkgutil

root = Path(__file__).resolve().parent
sys.path.insert(0, str(root))
import autoflow
from autoflow.config.model import AppConfig, InstanceConfig, DebugConfig, RetryConfig, OcrConfig
from autoflow.runtime.runner import DeviceRun, TaskRunner
from autoflow.runtime.worker_entry import worker_main
from autoflow.runtime.scripts import read_script
from autoflow.runtime.supervisor import Supervisor


class SimRun(DeviceRun):
    @staticmethod
    def connect_backend(*args, **kwargs):
        return Mock(width=1920, height=1080), False


class SimRunner(TaskRunner):
    run_factory = SimRun


class SimSupervisor(Supervisor):
    worker_target = staticmethod(partial(worker_main, runner_factory=SimRunner))


def main():
    assert Path(autoflow.__file__).resolve().parent == root / 'autoflow'
    for item in pkgutil.walk_packages(autoflow.__path__, 'autoflow.'):
        if not item.name.endswith('.__main__'):
            importlib.import_module(item.name)
    first = InstanceConfig('alpha', backend='adb', adb_serial='simulation-a')
    config = AppConfig(schema_version=1, timezone='UTC', root_dir=root, config_path=root / 'config.json',
        mumu_path=None, adb_path=None, discover_mumu_instances=False,
        instances=(first, replace(first, id='beta', adb_serial='simulation-b')),
        ocr=OcrConfig(enabled=False), scheduler={}, retry=RetryConfig(), log_dir=root / 'logs',
        artifact_dir=root / 'artifacts', save_screenshots=False, debug=DebugConfig(), raw={})
    with SimSupervisor(config) as supervisor:
        workers = list(supervisor.workers.values())
        group = supervisor.run_script(read_script(root, 'demo.py'), ['alpha', 'beta'], {}, wait=False)
        result = supervisor.wait_for(group, timeout_seconds=15)
        assert result['status'] == 'succeeded', result
        assert len(result['run_ids']) == 2
    assert len(workers) == 2 and all(w.process.exitcode == 0 for w in workers)
    assert not any(k.startswith(('src.autoflow', 'src.oooonmyoji')) for k in sys.modules)


if __name__ == '__main__':
    main()
'''


def test_standalone_source_tree(tmp_path):
    import autoflow
    package = Path(autoflow.__file__).resolve().parent
    shutil.copytree(package, tmp_path / 'autoflow', ignore=shutil.ignore_patterns('__pycache__', '*.pyc'))
    scripts = tmp_path / 'scripts'
    scripts.mkdir()
    (scripts / 'demo.py').write_text(
        'from autoflow.sdk.barrier import sync\nimport sys\ndef run(game):\n'
        '    assert not any(k.startswith(("src.autoflow", "src.oooonmyoji")) for k in sys.modules)\n'
        '    sync(game, "pair", 5)\n    return 42\n', encoding='utf8')
    probe = tmp_path / 'probe.py'
    probe.write_text(PROBE, encoding='utf8')
    subprocess.run([sys.executable, '-I', str(probe)], cwd=tmp_path, check=True, timeout=45)
