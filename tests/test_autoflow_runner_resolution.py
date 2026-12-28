from dataclasses import replace
from unittest.mock import Mock

from autoflow.runtime import runner
from .test_autoflow_runner import setup_job


def test_runner_maps_snapshot_resolution_to_device(tmp_path, monkeypatch):
    config, job = setup_job(tmp_path)
    job = replace(job, script=replace(job.script, resolution=(800, 450)))
    device = Mock(width=1600, height=900)
    monkeypatch.setattr(runner, 'connect_at_task_boundary', lambda *a, **kw: (device, False))
    task = runner.TaskRunner(config)
    factory = Mock(side_effect=task.session_factory)
    task.session_factory = factory
    record = task.execute(job, config.instances[0])
    assert record.status.value == 'succeeded', record.error
    mapper = factory.call_args.kwargs['mapper']
    assert (mapper.reference_width, mapper.reference_height) == (800, 450)
    assert mapper.point(100, 75) == (200, 150)
    device.close.assert_called_once_with()