from dataclasses import replace
from unittest.mock import Mock, patch

import pytest

from autoflow.runtime.supervisor import Supervisor
from .test_autoflow_runner import setup_job


def test_partial_start_rolls_back_and_allows_restart(tmp_path):
    config, _ = setup_job(tmp_path)
    config = replace(config, instances=(*config.instances, replace(config.instances[0], id='peer')))
    supervisor = Supervisor(config)
    supervisor.artifact_cleaner = Mock(return_value={})
    context = Mock()
    processes = [Mock() for _ in range(4)]
    for process in processes:
        process.pid = 123
        process.exitcode = 0
        process.is_alive.return_value = False
    processes[1].start.side_effect = OSError('spawn failure')
    context.Process.side_effect = processes
    with patch('multiprocessing.get_context', return_value=context):
        try:
            with pytest.raises(OSError, match='spawn failure'):
                supervisor.start()
            processes[0].join.assert_called_once()
            assert not supervisor.workers
            assert supervisor.event_queue is None
            assert not supervisor._artifact_cleanup_thread.is_alive()
            supervisor.start()
            assert set(supervisor.workers) == {'demo', 'peer'}
        finally:
            supervisor.stop()