"""Exercise the portable worker with actual spawn queues, no emulator."""

import multiprocessing as mp
import time
from queue import Empty
from unittest.mock import Mock

from autoflow.runtime import runner
from autoflow.runtime.remote_ocr import RemoteOcrEngine
from autoflow.runtime.worker import serve_worker
from .test_autoflow_runner import setup_job


def _child(config, instance, commands, controls, events, replies):
    device = Mock(width=1920, height=1080)
    runner.connect_at_task_boundary = Mock(return_value=(device, False))
    task = runner.TaskRunner(config)

    def execute(job, target, **kwargs):
        try:
            kwargs['ocr_engine'].recognize(b'probe')
        except runner.CancelledError:
            assert kwargs['cancel_event'].is_set()
        return task.execute(job, target, **kwargs)

    serve_worker(execute, instance, commands, controls, events, replies, ocr_factory=RemoteOcrEngine)
    device.close.assert_called_once_with()


def _receive(events, kind):
    deadline = time.monotonic() + 15
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise AssertionError(f'timed out waiting for {kind}')
        try:
            event = events.get(timeout=remaining)
        except Empty as exc:
            raise AssertionError(f'missing {kind}') from exc
        if event['type'] == kind:
            return event


def test_spawn_cancel_during_ocr_then_reuse_worker(tmp_path):
    config, job = setup_job(tmp_path)
    ctx = mp.get_context('spawn')
    channels = [ctx.Queue() for _ in range(4)]
    commands, controls, events, replies = channels
    child = ctx.Process(target=_child, args=(config, config.instances[0], *channels))
    child.start()
    try:
        commands.put({'type': 'run', 'job': job, 'run_id': 'first'})
        first = _receive(events, 'ocr_request')
        assert first['instance_id'] == 'demo' and first['image'] == b'probe'
        controls.put({'type': 'cancel', 'run_id': 'first'})
        cancelled = _receive(events, 'result')
        assert cancelled['run_id'] == 'first' and cancelled['status'] == 'cancelled'
        commands.put({'type': 'run', 'job': job, 'run_id': 'second'})
        second = _receive(events, 'ocr_request')
        assert second['id'] != first['id']
        replies.put({'id': first['id'], 'error': 'obsolete'})
        replies.put({'id': second['id'], 'results': []})
        result = _receive(events, 'result')
        assert result['run_id'] == 'second' and result['status'] == 'succeeded'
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