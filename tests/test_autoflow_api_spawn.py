from dataclasses import replace
from functools import partial
from uuid import uuid4

import pytest

from autoflow.api import Supervisor, read_script, submit
from autoflow.runtime.worker_entry import worker_main
from .test_autoflow_runner import setup_job
from .test_autoflow_worker_entry import OfflineRunner


class SimSupervisor(Supervisor):
    worker_target = staticmethod(partial(worker_main, runner_factory=OfflineRunner))


@pytest.mark.parametrize('count', [1, 2])
def test_spawn_handle_wait_and_cached_result(tmp_path, count):
    config, _ = setup_job(tmp_path)
    instances = tuple(replace(config.instances[0], backend='adb', adb_serial=uuid4().hex, id=f'demo{i}') for i in range(count))
    script = tmp_path / 'scripts' / 'sync.py'
    script.write_text('from autoflow.sdk.barrier import sync\ndef run(game):\n    sync(game, "start", 5)\n    return 42\n', encoding='utf8')
    with SimSupervisor(replace(config, instances=instances)) as supervisor:
        handle = submit(supervisor, read_script(tmp_path, script.name), [i.id for i in instances])
        result = handle.wait(15)
        assert result['status'] == 'succeeded', result
        if count == 1:
            assert result['output'] == 42
        else:
            assert result['group_id'] == handle.run_id
            assert len(result['run_ids']) == count
        assert handle.wait(0) is result
        assert not handle.cancel()


def test_spawn_handle_timeout_cancel_then_reuse(tmp_path):
    config, job = setup_job(tmp_path)
    instance = replace(config.instances[0], backend='adb', adb_serial=uuid4().hex)
    path = tmp_path / 'scripts' / 'pending.py'
    path.write_text('def run(game):\n    import time\n    for _ in range(1000):\n        game.check()\n        time.sleep(0.01)\n', encoding='utf8')
    with SimSupervisor(replace(config, instances=(instance,))) as supervisor:
        handle = submit(supervisor, read_script(tmp_path, path.name), [instance.id])
        with pytest.raises(TimeoutError):
            handle.wait(0)
        assert handle.cancel()
        assert handle.wait(15)['status'] == 'cancelled'
        assert not handle.cancel()
        assert submit(supervisor, job.script, [instance.id]).wait(15)['output'] == 42