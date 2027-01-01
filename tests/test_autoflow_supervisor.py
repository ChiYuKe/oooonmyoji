from dataclasses import replace
from functools import partial
import json

from autoflow.runtime.scripts import read_script
from autoflow.runtime.supervisor import Supervisor
from autoflow.runtime.worker_entry import worker_main
from .test_autoflow_runner import setup_job
from .test_autoflow_worker_entry import OfflineRunner


def test_sync_group_persists_without_sending_result_to_itself(tmp_path, monkeypatch):
    config, job = setup_job(tmp_path)
    config = replace(config, instances=(*config.instances, replace(config.instances[0], id="peer", mumu_index=1)))
    script = tmp_path / "scripts" / "large.py"
    script.write_text('def run(game):\n    return "x" * 150000\n', encoding="utf8")
    supervisor = Supervisor(config)
    supervisor._workers_lifecycle.worker_target = partial(worker_main, runner_factory=OfflineRunner)
    with supervisor:
        # Intercept parent writes so a regression fails instead of hanging pytest at exit.
        sent = []
        monkeypatch.setattr(supervisor.event_queue, "put", sent.append)
        group = supervisor.run_script(read_script(tmp_path, script.name), [job.instance, "peer"], {}, wait=True)
        record = json.loads((config.artifact_dir / "runs" / f"{group}.json").read_text(encoding="utf8"))
        assert record["status"] == "succeeded"
        assert [len(row["record"]["output"]) for row in record["runs"]] == [150000, 150000]
        assert not sent


def test_portable_group_without_host_services(tmp_path):
    config, job = setup_job(tmp_path)
    config = replace(config, instances=(*config.instances, replace(config.instances[0], id="peer", mumu_index=1)))
    script = tmp_path / "scripts" / "pair.py"
    script.write_text('from autoflow.sdk.barrier import sync\ndef run(game):\n    sync(game, "pair", 5)\n    return 42\n', encoding="utf8")
    supervisor = Supervisor(config)
    supervisor._workers_lifecycle.worker_target = partial(worker_main, runner_factory=OfflineRunner)
    with supervisor:
        workers = list(supervisor.workers.values())
        assert len(workers) == 2
        group = supervisor.run_script(read_script(tmp_path, script.name), [job.instance, 'peer'], {}, wait=False)
        record = supervisor.wait_for(group, timeout_seconds=15)
        assert record['status'] == 'succeeded', record
        assert len(record['run_ids']) == 2
        for child in record['run_ids']:
            path = config.artifact_dir / 'runs' / f'{child}.json'
            assert json.loads(path.read_text(encoding='utf8'))['output'] == 42
    assert all(worker.process.exitcode == 0 for worker in workers)
