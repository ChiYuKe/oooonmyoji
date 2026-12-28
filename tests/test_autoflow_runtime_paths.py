from dataclasses import replace
from pathlib import Path
from unittest.mock import Mock

from autoflow.runtime import runner
from autoflow.runtime.supervisor import Supervisor
from .test_autoflow_runner import setup_job


def test_relative_runtime_dirs_survive_chdir(tmp_path, monkeypatch):
    root = tmp_path / 'alpha'
    root.mkdir()
    config, job = setup_job(root)
    config = replace(config, root_dir=Path('alpha'), config_path=Path('config/settings.json'),
                     log_dir=Path('local-logs'), artifact_dir=Path('outputs'))
    monkeypatch.chdir(tmp_path)
    task = runner.TaskRunner(config)
    supervisor = Supervisor(config)
    assert supervisor.config == task.config
    assert supervisor.config.config_path == root / 'config/settings.json'
    assert supervisor.config.artifact_dir == root / 'outputs'
    assert supervisor.config.log_dir == root / 'local-logs'
    assert config.root_dir == Path('alpha')
    other = tmp_path / 'beta'
    other.mkdir()
    monkeypatch.chdir(other)
    monkeypatch.setattr(runner, 'connect_at_task_boundary', lambda *a, **kw: (Mock(width=1920, height=1080), False))
    result = task.execute(job, config.instances[0])
    assert result.status.value == 'succeeded', result.error
    assert supervisor._group_store(result.run_id).read(default={})['output'] == 42
    assert Path(result.details['events_file']).parent == root / 'outputs' / 'runs'
    assert list((root / 'local-logs').glob('events-*.jsonl'))
    assert not list(other.iterdir())
