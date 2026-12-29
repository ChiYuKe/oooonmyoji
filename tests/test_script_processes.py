"""Run the production worker protocol in spawned processes, with no device or OCR model."""

from __future__ import annotations

import json
import time
from dataclasses import replace

import pytest

from src.oooonmyoji.config import load_config
from autoflow.runtime.scripts import read_script
from src.oooonmyoji.runtime.supervisor import Supervisor


class _Device:
    width, height = 1920, 1080

    def close(self):
        pass


def _offline_worker(config, instance, *queues):
    import sys
    from autoflow.runtime import runner
    from src.oooonmyoji.runtime.worker import _instance_worker

    class NoGraphImports:
        @staticmethod
        def find_spec(fullname, path=None, target=None):
            if fullname.startswith(("src.oooonmyoji.workflows", "src.oooonmyoji.actions", "src.oooonmyoji.runtime.context")):
                raise AssertionError(fullname)

    sys.meta_path.insert(0, NoGraphImports)
    runner.connect_at_task_boundary = lambda *args, **kwargs: (_Device(), False)
    _instance_worker(config, instance, *queues)


class _OfflineSupervisor(Supervisor):
    worker_target = staticmethod(_offline_worker)

    def _handle_ocr(self, event):
        # Keep the real request/response queues and request id, replace only the model.
        instance = event["instance_id"]
        self.workers[instance].response_queue.put({"id": event["id"], "results": [instance]})


@pytest.fixture
def offline(tmp_path, request):
    names = ["one", "two", "three", "four"][:getattr(request, "param", 2)]
    config_path = tmp_path / "settings.json"
    config_path.write_text(json.dumps({
        "schema_version": 2, "artifact_dir": "artifacts", "log_dir": "logs",
        "instances": [{"id": name, "backend": "adb", "adb_serial": name} for name in names],
    }), encoding="utf-8")
    scripts = tmp_path / "scripts"
    scripts.mkdir()

    def snapshot(body, *, header=""):
        path = scripts / "probe.py"
        path.write_text(header + "def run(game):\n" + "".join("    " + line + "\n" for line in body.splitlines()), encoding="utf-8")
        return read_script(tmp_path, path.name)

    supervisor = _OfflineSupervisor(load_config(config_path, devices_only=True))
    try:
        yield supervisor, snapshot
    finally:
        supervisor.stop(wait_seconds=3)


def _record(supervisor, run_id):
    return json.loads((supervisor.config.artifact_dir / "runs" / f"{run_id}.json").read_text("utf-8"))


def test_spawn_uses_snapshot_and_reuses_device_after_cancel(offline):
    supervisor, snapshot = offline
    first = snapshot("return [game.index, game.count]")
    sleeper = snapshot("game.sleep(30)")
    run_id = supervisor.run_script(first, ["one"], {}, wait=False)
    result = supervisor.wait_for(run_id, timeout_seconds=15)
    assert result["status"] == "succeeded" and result["output"] == [0, 1]
    assert result["source_hash"] == first.file_hash
    pending = supervisor.run_script(sleeper, ["one"], {}, wait=False)
    assert supervisor.cancel_instance("one")
    assert supervisor.wait_for(pending, timeout_seconds=5)["status"] == "cancelled"
    again = supervisor.run_script(first, ["one"], {}, wait=False)
    assert supervisor.wait_for(again, timeout_seconds=5)["status"] == "succeeded"


def test_partial_dispatch_cancels_first_worker_and_allows_retry(offline, monkeypatch):
    supervisor, snapshot = offline
    script = snapshot("game.sleep(30)")
    supervisor.start()
    submitted = []
    first = supervisor.workers["one"].command_queue
    put = first.put

    def record(command):
        put(command)
        if command["type"] == "run":
            submitted.append(command["run_id"])

    def fail(command):
        raise OSError("second queue unavailable")

    with monkeypatch.context() as patch:
        patch.setattr(first, "put", record)
        patch.setattr(supervisor.workers["two"].command_queue, "put", fail)
        with pytest.raises(OSError, match="second queue unavailable"):
            supervisor.run_script(script, ["one", "two"], {}, wait=False)
    assert len(submitted) == 1
    assert supervisor.wait_for(submitted[0], timeout_seconds=15)["status"] == "cancelled"
    retry = supervisor.run_script(snapshot("return game.index"), ["one", "two"], {})
    assert _record(supervisor, retry)["status"] == "succeeded"


def test_spawn_group_services_shared_ocr_and_preserves_order(offline):
    supervisor, snapshot = offline
    script = snapshot("return [game.index, game.count, game.context.ocr_engine.recognize('frame')]")
    group = supervisor.run_script(replace(script, timeout_seconds=8), ["two", "one"], {})
    record = _record(supervisor, group)
    assert record["status"] == "succeeded", record
    assert [row["record"]["output"] for row in record["runs"]] == [[0, 2, ["two"]], [1, 2, ["one"]]]
    assert not supervisor._runs


@pytest.mark.parametrize("offline", [4], indirect=True)
def test_two_concurrent_groups_share_ocr_and_route_results(offline):
    supervisor, snapshot = offline
    script = snapshot("return [game.context.ocr_engine.recognize('frame') for _ in range(3)]")
    pairs = [["two", "one"], ["four", "three"]]
    ids = [supervisor.run_script(script, pair, {}, wait=False) for pair in pairs]
    results = supervisor.wait_for_all(ids[::-1], timeout_seconds=20)
    assert list(results) == ids[::-1]
    for group_id, pair in zip(ids, pairs):
        assert [row["record"]["output"] for row in results[group_id]["runs"]] == [[[name]] * 3 for name in pair]
    assert not supervisor._runs and not supervisor._groups and not supervisor._run_groups


def test_cancel_reused_instance_while_old_peer_is_running(offline):
    supervisor, snapshot = offline
    script = snapshot("if game.index: game.sleep(60)")
    group = supervisor.run_script(script, ["one", "two"], {}, wait=False)
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        with supervisor._group_lock:
            if "one" not in supervisor._runs.values():
                break
        time.sleep(0.02)
    pending = supervisor.run_script(snapshot("game.sleep(60)"), ["one"], {}, wait=False)
    assert supervisor.cancel_instance("one")
    assert supervisor.wait_for(pending, timeout_seconds=5)["status"] == "cancelled"
    assert supervisor.cancel_instance("two")
    result = supervisor.wait_for(group, timeout_seconds=5)
    assert [row["status"] for row in result["runs"]] == ["succeeded", "cancelled"]


def test_spawn_worker_crash_reports_interruption_and_restarts(offline):
    supervisor, snapshot = offline
    script = snapshot("import os\ngame.sleep(0.2)\nos._exit(23)")
    run_id = supervisor.run_script(script, ["one"], {}, wait=False)
    pid = supervisor.workers["one"].process.pid
    record = supervisor.wait_for(run_id, timeout_seconds=8)
    assert record["status"] == "interrupted"
    assert record["source_hash"] == script.file_hash
    assert supervisor.workers["one"].process.pid != pid
    retry = supervisor.run_script(snapshot("return 7"), ["one"], {}, wait=False)
    assert supervisor.wait_for(retry, timeout_seconds=8)["output"] == 7


@pytest.mark.parametrize("offline", [3], indirect=True)
@pytest.mark.parametrize("header,peer", [
    ("from autoflow import multi_instance\n@multi_instance(independent=True)\n", "succeeded"),
    ("from autoflow import multi_instance\n@multi_instance(independent=False)\n", "cancelled"),
    ("", "cancelled"),
])
def test_three_instance_failure_policy(offline, header, peer):
    supervisor, snapshot = offline
    script = snapshot("if game.index == 1: raise RuntimeError('failed')\ngame.sleep(2)\nreturn game.index", header=header)
    group = supervisor.run_script(script, ["one", "two", "three"], {}, wait=False)
    record = supervisor.wait_for(group, timeout_seconds=15)
    assert record["status"] == "failed"
    assert [row["status"] for row in record["runs"]] == [peer, "failed", peer]


def test_spawn_stopping_one_group_member_does_not_stop_the_other(offline):
    supervisor, snapshot = offline
    script = snapshot("game.sleep(30 if game.index == 0 else 0.5)\nreturn game.index")
    group = supervisor.run_script(script, ["one", "two"], {}, wait=False)
    assert supervisor.cancel_instance("one")
    record = supervisor.wait_for(group, timeout_seconds=10)
    assert [row["status"] for row in record["runs"]] == ["cancelled", "succeeded"]
    assert record["runs"][1]["record"]["output"] == 1


def test_spawn_group_timeout_cancels_both_children(offline):
    supervisor, snapshot = offline
    script = replace(snapshot("game.sleep(30)"), timeout_seconds=0.3)
    started = time.monotonic()
    group = supervisor.run_script(script, ["one", "two"], {})
    assert time.monotonic() - started < 10
    record = _record(supervisor, group)
    assert record["status"] == "failed"
    results = supervisor.wait_for_all(record["run_ids"], timeout_seconds=8, cancel_on_failure=False)
    assert all(item["status"] == "cancelled" for item in results.values())


def test_spawn_error_outside_step_matches_event_and_record(offline):
    supervisor, snapshot = offline
    script = snapshot("x = 1\nraise ValueError(x)")
    run_id = supervisor.run_script(script, ["one"], {}, wait=False)
    record = supervisor.wait_for(run_id, timeout_seconds=10)
    assert record["status"] == "failed"
    assert record["error_location"] == {"file": "scripts/probe.py", "function": "run", "line": 3}
    with open(record["details"]["events_file"], encoding="utf-8") as stream:
        terminal = json.loads(stream.readlines()[-1])
    assert terminal["error_location"] == record["error_location"]
    assert terminal["script"] == script.path.name and "workflow_id" not in terminal


@pytest.mark.parametrize('offline', [4], indirect=True)
def test_script_sync_reuses_name_between_rounds_and_isolates_groups(offline):
    supervisor, snapshot = offline
    script = snapshot('''from autoflow import sync
import time
rounds = []
for n in range(3):
    if n % 2 == game.index: game.sleep(0.07)
    start = time.monotonic()
    sync(game, '队伍就绪', 5)
    rounds.append([start, time.monotonic(), game.context.ocr_engine.recognize('frame')])
return rounds''')
    pairs = [['one', 'two'], ['three', 'four']]
    groups = [supervisor.run_script(script, pair, {}, wait=False) for pair in pairs]
    result = supervisor.wait_for_all(groups, timeout_seconds=15)
    for group, names in zip(groups, pairs):
        assert result[group]['status'] == 'succeeded', result[group]
        workers = [row['record']['output'] for row in result[group]['runs']]
        for arrivals in zip(*workers):
            assert max(row[0] for row in arrivals) <= min(row[1] for row in arrivals)
            assert [row[2] for row in arrivals] == [[n] for n in names]


def test_script_sync_timeout_and_next_group_recovers(offline):
    supervisor, snapshot = offline
    script = snapshot("from autoflow import sync\nif game.index: game.sleep(15)\nsync(game, '组队', 1)")
    group = supervisor.run_script(script, ['one', 'two'], {}, wait=False)
    result = supervisor.wait_for(group, timeout_seconds=10)
    assert result['runs'][0]['record']['error_category'] == 'script_timeout', result
    retry = snapshot("from autoflow import sync\nsync(game, '组队', 3)")
    assert _record(supervisor, supervisor.run_script(retry, ['one', 'two'], {}))['status'] == 'succeeded'


def test_script_sync_early_exit_releases_peer(offline):
    supervisor, snapshot = offline
    script = snapshot("from autoflow import sync\nif game.index: return\nsync(game, '组队', 60)")
    group = supervisor.run_script(script, ['one', 'two'], {}, wait=False)
    result = supervisor.wait_for(group, timeout_seconds=10)
    assert result['runs'][0]['status'] == 'failed'
    assert '同步失败' in result['runs'][0]['record']['error']
