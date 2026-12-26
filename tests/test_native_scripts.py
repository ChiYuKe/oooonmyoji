"""Native Python execution tests. No emulator, graph or action registry is needed."""

from dataclasses import replace
from unittest.mock import Mock
import io
import json
import pickle

import cv2
import pytest

from src.oooonmyoji.config import load_config
from src.oooonmyoji.exceptions import CancelledError, ConfigError
from src.oooonmyoji.runtime.runner import TaskRunner
from src.oooonmyoji.runtime.scripts import ScriptJob, execute_script, read_script
from src.oooonmyoji.runtime.supervisor import Supervisor
from src.oooonmyoji.sdk import Game, ScreenTimeout
from .test_screen_rules import ROOT, ReplayDevice
from .test_supervisor_integration import _write_config


def make_job(name, index=0, count=1):
    return ScriptJob(id="test", instance="fake", inputs={"轮数": 1}, script=read_script(ROOT, name), index=index, count=count)


def test_list_and_dispatch_validate_without_executing(tmp_path):
    folder = tmp_path / "scripts"
    folder.mkdir()
    path = folder / "任务.py"
    path.write_text('raise RuntimeError("not imported")\ndef run(game, *, 轮数=2): pass', encoding="utf8")
    script = read_script(tmp_path, path.name)
    assert script.inputs({}) == {"轮数": 2}
    for values in [{"轮数": True}, {"轮数": "1"}, {"次数": 2}]:
        with pytest.raises(ConfigError):
            script.inputs(values)
    for name in ["../任务.py", "_party.py", "任务.owf", str(path)]:
        with pytest.raises(ConfigError):
            read_script(tmp_path, name)
    path.write_text("def run(game, task=some_call()): pass", encoding="utf8")
    with pytest.raises(ConfigError):
        read_script(tmp_path, path.name)


@pytest.mark.parametrize("name,reward,count", [("御魂.py", "souls_reward", 2), ("觉醒.py", "awakening_reward", 3)])
@pytest.mark.parametrize("index", [0, 1])
def test_task_runner_uses_native_path(tmp_path, monkeypatch, name, reward, count, index):
    config = replace(load_config(_write_config(tmp_path)), root_dir=ROOT)
    device = ReplayDevice()
    device.width, device.height = 1920, 1080
    device.close = Mock()
    device.frame(reward)
    if index:
        device.frame("ready")
    else:
        device.frame("room", "challenge")
        device.frame("battle")
    device.frame(reward)
    device.frame("room")
    monkeypatch.setattr("src.oooonmyoji.runtime.runner.connect_at_task_boundary", lambda *a, **kw: (device, False))
    job = make_job(name, index, count)
    record = TaskRunner(config).execute(job, config.instance("fake"))
    assert record.status.value == "succeeded", record.error
    assert record.output == 1
    assert len(device.clicks) == 3
    assert record.source_hash == job.script.file_hash
    assert record.step_history[-1]["status"] == "succeeded"
    assert record.step_history[-1]["source"]["file"].startswith("scripts/")
    device.close.assert_called_once()


def test_cancellation_precedes_loading_user_code():
    job = make_job("御魂.py")
    context = Mock(template_root=ROOT)
    context.check_cancelled.side_effect = CancelledError("stop")
    result = execute_script(job.script, job, context, Mock(), Mock())
    assert result.status.value == "cancelled"
    context.capture.assert_not_called()


def test_one_capture_one_decode_one_match_per_frame(monkeypatch):
    device = ReplayDevice()
    device.frame("room")
    context = Mock(template_root=ROOT, mapper=Mock(scale_x=1, scale_y=1))
    context.mapper.rect.side_effect = lambda rect: rect
    context.capture.side_effect = device.capture
    decode = Mock(wraps=cv2.imdecode)
    match = Mock(wraps=cv2.matchTemplate)
    monkeypatch.setattr(cv2, "imdecode", decode)
    monkeypatch.setattr(cv2, "matchTemplate", match)
    game = Game(context)
    game.load("party")
    frame = game.frame()
    assert frame.find("room") is frame.find("room")
    assert context.capture.call_count == match.call_count == decode.call_count == 1
    assert game.visible("room")
    assert context.capture.call_count == match.call_count == 2
    assert decode.call_count == 1
    with pytest.raises(ScreenTimeout):
        game.wait("challenge", timeout=0)
    context.tap.assert_not_called()


def test_group_uses_ordered_script_snapshots(tmp_path, monkeypatch):
    config = load_config(_write_config(tmp_path))
    config = replace(config, instances=(config.instance("fake"), replace(config.instance("fake"), id="other")))
    supervisor = Supervisor(config)
    monkeypatch.setattr(supervisor, "start", Mock())
    monkeypatch.setattr(supervisor, "check_workers", Mock())
    monkeypatch.setattr(supervisor, "_wait_group_poll", Mock())
    monkeypatch.setattr(supervisor, "_finish_group", Mock())
    supervisor.workers.update({"fake": Mock(), "other": Mock()})
    script = read_script(ROOT, "御魂.py")
    with pytest.raises(ValueError):
        supervisor.run_script(script, ["fake", "fake"], {})
    group_id = supervisor.run_script(script, ["other", "fake"], {"轮数": 3})
    group = json.loads((config.artifact_dir / "runs" / f"{group_id}.json").read_text("utf8"))
    assert group["script"] == script.path.name and group["source_hash"] == script.file_hash
    assert "node_id" not in group and "workflow_id" not in group
    assert all("max_attempts" not in child and "script" in child for child in group["runs"])
    assert group["cancel_on_failure"] and group["wait_for"] == "all"
    for index, key in enumerate(("other", "fake")):
        queued = supervisor.workers[key].command_queue.put.call_args.args[0]["job"]
        job = pickle.loads(pickle.dumps(queued))
        assert (job.index, job.count, job.script, job.inputs["轮数"]) == (index, 2, script, 3)


def test_script_group_admission_and_partial_dispatch_failure(tmp_path, monkeypatch):
    config = load_config(_write_config(tmp_path))
    config = replace(config, instances=(config.instance("fake"), replace(config.instance("fake"), id="other")))
    supervisor = Supervisor(config)
    monkeypatch.setattr(supervisor, "start", Mock())
    monkeypatch.setattr(supervisor, "check_workers", Mock())
    first, second = Mock(), Mock()
    supervisor.workers["fake"] = first
    script = read_script(ROOT, "御魂.py")
    with pytest.raises(RuntimeError, match="disabled"):
        supervisor.run_script(script, ["fake", "other"], {})
    first.command_queue.put.assert_not_called()
    supervisor.workers["other"] = second
    second.command_queue.put.side_effect = OSError("worker offline")
    with pytest.raises(OSError, match="offline"):
        supervisor.run_script(script, ["fake", "other"], {})
    started = first.command_queue.put.call_args.args[0]
    first.control_queue.put.assert_called_once_with({"type": "cancel", "run_id": started["run_id"]})
    assert not supervisor._groups
    with pytest.raises(RuntimeError, match="already"):
        supervisor.run_script(script, ["fake"], {}, wait=False)


def test_cli_check_does_not_require_a_graph_or_execute_script(tmp_path, capsys):
    from src.oooonmyoji.cli import main

    folder = tmp_path / "scripts"
    folder.mkdir()
    (folder / "任务.py").write_text('raise AssertionError("do not run")\ndef run(game, 次数=1): pass', encoding="utf8")
    config = tmp_path / "settings.json"
    config.write_text(json.dumps({"schema_version": 2, "instances": [{"id": "fake", "backend": "adb", "adb_serial": "fake"}]}))
    assert not load_config(config, devices_only=True).jobs
    assert main(["--config", str(config), "run-script", "任务.py", "--check", "--set", "次数=4"]) == 0
    assert json.loads(capsys.readouterr().out)["inputs"] == {"次数": 4}
    assert not (tmp_path / "workflows").exists()
    assert not (tmp_path / "plugins").exists()
    assert main(["--config", str(config), "run-script", "任务.py", "--source-hash", "outdated"]) == 2
    assert "重新载入" in capsys.readouterr().err


def test_inspect_unsaved_source_without_import(monkeypatch, capsys):
    from src.oooonmyoji.cli import main

    def inspect(source, expected):
        monkeypatch.setattr("sys.stdin", io.TextIOWrapper(io.BytesIO(source.encode())))
        assert main(["inspect-script", "草稿.py"]) == expected
        return json.loads(capsys.readouterr().out)

    valid = inspect('raise AssertionError()\ndef run(game, 次数=2): pass', 0)
    assert valid["defaults"] == {"次数": 2}
    invalid = inspect("def run(game):\n    if :", 1)
    assert invalid["line"] == 2 and invalid["column"] > 0


def test_workbench_replay_with_stdin_and_print(tmp_path, capsys, monkeypatch):
    import numpy as np
    from src.oooonmyoji.cli import main

    folder = tmp_path / "scripts"
    folder.mkdir()
    name = "回放.py"
    (folder / name).write_text(
        "def run(game, 次数=1):\n"
        "    with game.step('读取'):\n"
        "        print('diagnostic')\n"
        "        game.log('准备', n=次数)\n"
        "        game.frame()\n"
        "        return 次数\n", encoding="utf8")
    (tmp_path / "001.png").write_bytes(cv2.imencode(".png", np.zeros((108, 192, 3), dtype=np.uint8))[1].tobytes())
    script = read_script(tmp_path, name)
    monkeypatch.setattr("sys.stdin", io.TextIOWrapper(io.BytesIO('{"次数": 3}'.encode())))
    assert main(["--config", str(tmp_path / "config.json"), "run-script", name, "--inputs", "-",
                 "--source-hash", script.file_hash, "--replay", str(tmp_path)]) == 0
    result = json.loads(capsys.readouterr().out)
    assert result["output"] == 3 and result["captures"] == 1
    assert result["steps"][0]["source"]["line"] == 2
    assert result["logs"] == [{"message": "准备", "n": 3}]


def test_native_imports_do_not_load_workflow_engine():
    import subprocess
    import sys

    subprocess.run([sys.executable, "-c", """
import sys
from src.oooonmyoji.cli import build_parser
from src.oooonmyoji.runtime.runner import TaskRunner
from src.oooonmyoji.runtime.supervisor import Supervisor
build_parser().parse_args(['run-script', 'test.py'])
loaded = [name for name in sys.modules if name.startswith(("src.oooonmyoji.workflows", "src.oooonmyoji.actions", "src.oooonmyoji.runtime.context"))]
assert not loaded, loaded
"""], cwd=ROOT, check=True)
