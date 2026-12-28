"""Use one installed distribution and interpreter for two independent projects."""

import subprocess


PROBE = '''
import json
import sys
from importlib.metadata import distribution
from pathlib import Path
from unittest.mock import Mock
from uuid import uuid4

import autoflow as af
from autoflow.config.model import DebugConfig, OcrConfig, RetryConfig
from autoflow.runtime.runner import DeviceRun, TaskRunner


class OfflineRun(DeviceRun):
    @staticmethod
    def connect_backend(*args, **kwargs):
        return Mock(width=1920, height=1080), True


class OfflineRunner(TaskRunner):
    run_factory = OfflineRun


package = distribution('autoflow-device-sdk')
assert package.version == '0.1.0'
assert Path(af.__file__).resolve() == Path(package.locate_file('autoflow/__init__.py')).resolve()
instance = af.InstanceConfig('shared', backend='adb', adb_serial=uuid4().hex)
for index, name in enumerate(('alpha', 'beta', 'alpha')):
    root = Path.cwd() / name
    config = af.AppConfig(schema_version=1, timezone='UTC', config_path=root/'config.json', root_dir=root,
        mumu_path=None, adb_path=None, discover_mumu_instances=False, instances=(instance,),
        ocr=OcrConfig(enabled=False), scheduler={}, retry=RetryConfig(), log_dir=root/'logs',
        artifact_dir=root/'artifacts', save_screenshots=False, debug=DebugConfig(), raw={})
    paths = af.ProjectPaths.from_config(config)
    cache = paths.cache_file('same.txt')
    if index == 2:
        assert cache.read_text(encoding='utf8') == 'alpha'
    else:
        assert not cache.exists()
        cache.parent.mkdir(parents=True)
        cache.write_text(name, encoding='utf8')
    from autoflow.runtime.scripts import ScriptJob
    job = ScriptJob(id='demo', instance='shared', inputs={}, script=af.read_script(root, 'demo.py'), index=0, count=1)
    result = OfflineRunner(config).execute(job, instance, run_id='run-' + str(index))
    assert result.status.value == 'succeeded', result.error
    assert result.output == name
    assert Path(result.details['events_file']).resolve().parent == paths.artifacts / 'runs'
for name, expected in [('alpha', {'run-0', 'run-2'}), ('beta', {'run-1'})]:
    root = Path.cwd() / name
    records = list((root/'artifacts'/'runs').glob('*.json'))
    assert {p.stem for p in records} == expected
    assert all(json.loads(p.read_text(encoding='utf8'))['output'] == name for p in records)
assert not any(k.startswith(('src.autoflow', 'src.oooonmyoji')) for k in sys.modules)
'''


def test_installed_projects_share_sdk_not_helpers(tmp_path, sdk_wheel_python):
    for name in ('alpha', 'beta'):
        scripts = tmp_path / name / 'scripts'
        scripts.mkdir(parents=True)
        (scripts / '_local.py').write_text(f'NAME = {name!r}\n', encoding='utf8')
        (scripts / 'demo.py').write_text('from scripts._local import NAME\ndef run(game): return NAME\n', encoding='utf8')
    subprocess.run([sdk_wheel_python, '-I', '-c', PROBE], cwd=tmp_path, check=True, timeout=30)
