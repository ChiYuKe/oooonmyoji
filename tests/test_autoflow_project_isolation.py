"""Run identical relative script and helper names from two separate roots."""

import json
from pathlib import Path
from unittest.mock import Mock

from autoflow.runtime import runner
from autoflow.runtime.scripts import ScriptJob, read_script
from .test_autoflow_runner import setup_job


def test_interleaved_projects_use_local_helpers_and_outputs(tmp_path, monkeypatch):
    projects = {}
    for name in ('alpha', 'beta'):
        root = tmp_path / name
        root.mkdir()
        config, _ = setup_job(root)
        folder = root / 'scripts'
        (folder / '_local_value.py').write_text(f'VALUE = {name!r}\n', encoding='utf8')
        (folder / 'main.py').write_text(
            'from scripts._local_value import VALUE\ndef run(game):\n    return VALUE\n', encoding='utf8',
        )
        projects[name] = config, ScriptJob(id='job', instance='demo', inputs={}, index=0, count=1,
                                           script=read_script(root, 'main.py'))

    monkeypatch.setattr(runner, 'connect_at_task_boundary', lambda *a, **kw: (Mock(width=1920, height=1080), False))
    for index, name in enumerate(('alpha', 'beta', 'alpha')):
        config, job = projects[name]
        record = runner.TaskRunner(config).execute(job, config.instances[0], run_id=f'local-{index}')
        assert record.status.value == 'succeeded', record.error
        assert record.output == name
        assert Path(record.details['events_file']).resolve().parent == config.artifact_dir / 'runs'

    for name, (config, _) in projects.items():
        expected = {'local-0', 'local-2'} if name == 'alpha' else {'local-1'}
        records = list((config.artifact_dir / 'runs').glob('*.json'))
        assert {p.stem for p in records} == expected
        assert all(json.loads(p.read_text(encoding='utf8'))['output'] == name for p in records)
        logged = {json.loads(line)['run_id'] for log in config.log_dir.glob('events-*.jsonl')
                  for line in log.read_text(encoding='utf8').splitlines() if json.loads(line)['event'] == 'run.finished'}
        assert logged == expected