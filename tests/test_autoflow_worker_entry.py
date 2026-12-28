"""Run the production worker entry using spawn, without emulator discovery."""

from dataclasses import replace
import multiprocessing as mp
from unittest.mock import Mock

import pytest

from autoflow.runtime.runner import DeviceRun, TaskRunner
from autoflow.runtime.worker_entry import worker_main
from .test_autoflow_runner import setup_job
from .test_autoflow_spawn import _receive


class OfflineRun(DeviceRun):
    @staticmethod
    def connect_backend(*args, **kwargs):
        return Mock(width=1920, height=1080), False


class OfflineRunner(TaskRunner):
    run_factory = OfflineRun


@pytest.mark.parametrize('custom', [False, True])
def test_worker_entry_spawn(tmp_path, custom):
    config, job = setup_job(tmp_path)
    # The default path fails at input validation, before any backend can open.
    if not custom:
        job = replace(job, instance='other')
    ctx = mp.get_context('spawn')
    queues = [ctx.Queue() for _ in range(4)]
    commands, controls, events, _ = queues
    child = ctx.Process(target=worker_main, args=(config, config.instances[0], *queues),
                        kwargs={'runner_factory': OfflineRunner} if custom else {})
    child.start()
    try:
        commands.put({'type': 'run', 'job': job, 'run_id': 'demo-run'})
        result = _receive(events, 'result')
        assert result['run_id'] == 'demo-run'
        if custom:
            assert result['status'] == 'succeeded', result
            assert result['record']['output'] == 42
        else:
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
        for channel in queues:
            channel.cancel_join_thread()
            channel.close()