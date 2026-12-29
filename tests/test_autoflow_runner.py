"""Offline runner boundaries, without real devices or model files."""

import json
from pathlib import Path
import subprocess
import sys
from unittest.mock import Mock

from autoflow.config.model import AppConfig, DebugConfig, InstanceConfig, OcrConfig, RetryConfig
from autoflow.runtime import runner
from autoflow.runtime.scripts import ScriptJob, read_script


def setup_job(root):
    instance = InstanceConfig('demo')
    config = AppConfig(
        schema_version=1, timezone='UTC', root_dir=root, config_path=root / 'config.json',
        mumu_path=None, adb_path=None, discover_mumu_instances=False, instances=(instance,),
        ocr=OcrConfig(enabled=False), scheduler={}, retry=RetryConfig(), log_dir=root / 'logs',
        artifact_dir=root / 'artifacts', save_screenshots=False, debug=DebugConfig(), raw={},
    )
    scripts = root / 'scripts'
    scripts.mkdir()
    (scripts / 'demo.py').write_text('def run(game):\n    return 42\n', encoding='utf8')
    return config, ScriptJob(id='sample', instance='demo', inputs={}, script=read_script(root, 'demo.py'), index=0, count=1)


def isolated_run(root):
    config, job = setup_job(root)
    device = Mock(width=1920, height=1080)
    runner.connect_at_task_boundary = Mock(return_value=(device, False))
    record = runner.run_job(config, job)
    assert record.status.value == 'succeeded', record.error
    assert record.output == 42
    device.close.assert_called_once_with()
    events = [json.loads(line) for line in Path(record.details['events_file']).read_text(encoding='utf8').splitlines()]
    assert events[0]['type'] == 'run_started'
    assert events[-1]['type'] == 'run_finished'
    assert all(event['run_id'] == record.run_id for event in events)
    assert not any(name.startswith('src.oooonmyoji') for name in sys.modules)


def test_without_host(tmp_path):
    source = Path(__file__).resolve()
    subprocess.run([sys.executable, '-I', '-c',
                    'import sys, runpy; sys.path.insert(0, sys.argv[1]); runpy.run_path(sys.argv[2], run_name="__main__")',
                    str(source.parents[1]), str(source), str(tmp_path)], cwd=tmp_path, check=True, timeout=30)


def test_failed_session_releases_device_and_lock(tmp_path, monkeypatch):
    config, job = setup_job(tmp_path)
    device = Mock(width=1920, height=1080)
    monkeypatch.setattr(runner, 'connect_at_task_boundary', lambda *a, **kw: (device, False))
    broken = runner.TaskRunner(config)
    broken.session_factory = Mock(side_effect=RuntimeError('session failed'))
    failed = broken.execute(job, config.instances[0])
    assert failed.status.value == 'failed' and failed.error == 'session failed'
    device.close.assert_called_once_with()
    assert (config.artifact_dir / 'demo' / failed.run_id / 'failure.json').is_file()
    retry = runner.run_job(config, job)
    assert retry.status.value == 'succeeded', retry.error
    assert device.close.call_count == 2


def test_host_uses_detection_session(tmp_path, monkeypatch):
    from src.oooonmyoji.runtime import runner as host
    from src.oooonmyoji.runtime.session import DeviceSession

    config, job = setup_job(tmp_path)
    device = Mock(width=1920, height=1080)
    monkeypatch.setattr(host.DeviceRun, 'connect_backend', staticmethod(lambda *a, **kw: (device, False)))
    monkeypatch.setattr(host.DeviceRun, 'live_view_factory', None)
    factory = Mock(side_effect=DeviceSession)
    task = host.TaskRunner(config)
    assert task.session_factory is DeviceSession
    task.session_factory = factory
    record = task.execute(job, config.instances[0])
    assert record.status.value == 'succeeded', record.error
    factory.assert_called_once()
    assert callable(DeviceSession.detect_objects)
    device.close.assert_called_once_with()


if __name__ == '__main__':
    isolated_run(Path(sys.argv[-1]))