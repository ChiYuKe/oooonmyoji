"""Exercise the host runner through the portable spawn entry without real devices."""

import multiprocessing as mp
from unittest.mock import Mock

from autoflow.runtime.worker_entry import worker_main
from src.oooonmyoji.runtime import runner as host
from src.oooonmyoji.runtime.session import DeviceSession
from .test_autoflow_runner import setup_job
from .test_autoflow_spawn import _receive


class HostProbe(host.TaskRunner):
    def __init__(self, config):
        super().__init__(config)
        assert self.session_factory is DeviceSession
        self.device = Mock(width=1920, height=1080)
        host.connect_at_task_boundary = Mock(return_value=(self.device, False))
        host.DeviceRun.live_view_factory = None

    def execute(self, *args, **kwargs):
        record = super().execute(*args, **kwargs)
        self.device.close.assert_called_once_with()
        return record


def test_host_runner_survives_spawn(tmp_path):
    config, job = setup_job(tmp_path)
    ctx = mp.get_context('spawn')
    channels = [ctx.Queue() for _ in range(4)]
    commands, controls, events, _ = channels
    child = ctx.Process(target=worker_main, args=(config, config.instances[0], *channels),
                        kwargs={'runner_factory': HostProbe})
    child.start()
    try:
        commands.put({'type': 'run', 'job': job, 'run_id': 'host-probe'})
        result = _receive(events, 'result')
        assert result['run_id'] == 'host-probe'
        assert result['status'] == 'succeeded', result
        assert result['record']['output'] == 42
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