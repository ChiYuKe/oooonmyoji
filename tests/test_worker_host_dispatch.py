"""Verify the host process target delegates to the shared runtime."""

from unittest.mock import patch

from src.oooonmyoji.runtime import worker
from src.oooonmyoji.runtime.runner import TaskRunner


def test_host_entry_forwards_channels_and_runner():
    arguments = tuple(object() for _ in range(6))
    with patch('src.oooonmyoji.runtime.worker.worker_main') as entry:
        worker._instance_worker(*arguments)
    entry.assert_called_once_with(*arguments, runner_factory=TaskRunner)


def test_spawn_host_entry_rejects_wrong_instance(tmp_path):
    from dataclasses import replace
    import multiprocessing as mp

    from .test_autoflow_runner import setup_job
    from .test_autoflow_spawn import _receive

    config, job = setup_job(tmp_path)
    instance = replace(config.instances[0], backend='adb', adb_serial=None)
    config = replace(config, instances=(instance,))
    ctx = mp.get_context('spawn')
    channels = [ctx.Queue() for _ in range(4)]
    commands, controls, events, _ = channels
    child = ctx.Process(target=worker._instance_worker, args=(config, instance, *channels))
    child.start()
    try:
        commands.put({'type': 'run', 'job': replace(job, instance='other'), 'run_id': 'host-invalid'})
        result = _receive(events, 'result')
        assert result['run_id'] == 'host-invalid'
        assert result['status'] == 'failed'
        assert '脚本实例或编号无效' in result['record']['error']
        controls.put({'type': 'stop'})
        commands.put({'type': 'stop'})
        child.join(10)
        assert child.exitcode == 0
    finally:
        if child.is_alive():
            child.terminate()
            child.join(5)
        for channel in channels:
            channel.cancel_join_thread()
            channel.close()
