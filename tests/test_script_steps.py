from unittest.mock import Mock

from src.oooonmyoji.runtime.debug import DebugStepRecorder
from src.oooonmyoji.runtime.live_view import step_summary
from src.oooonmyoji.runtime.runner import _step_event_payload
from src.oooonmyoji.sdk import Game


def test_nested_python_steps_and_screenshots(tmp_path, monkeypatch):
    context = Mock(template_root=tmp_path, artifact_dir=tmp_path)
    events = []
    game = Game(context, on_start=events.append, on_step=events.append)
    with game.step("outer"), game.step("inner"):
        pass
    assert [event["status"] for event in events] == ["running", "running", "succeeded", "succeeded"]
    for event, depth in zip(events, (1, 2, 2, 1)):
        for step in (event, step_summary(event)):
            assert step["step_path"] == ["py_1", "py_2"][:depth]
            assert step["name"] == ("outer" if depth == 1 else "inner")
            assert step["action"] == "python"
            assert not any(key.startswith(("node_", "workflow_")) for key in step)

    monkeypatch.setattr("src.oooonmyoji.runtime.runner.make_thumbnail_base64", lambda frame: "thumb")
    context.save_frame.return_value = tmp_path / "step-py_2.png"
    payload = _step_event_payload("run", context, events[2], save_screenshots=True)
    assert payload["thumbnail"] == "thumb"
    assert payload["screenshot"] == str(context.save_frame.return_value)
    recorder = DebugStepRecorder(context, annotate=False)
    path = recorder.record(events[2])
    assert path.name == "000001-python-py_2-succeeded.png"
    assert recorder.record(events[2]) == path
    context.capture.assert_called_once()


def test_historical_step_aliases():
    summary = step_summary({"node_name": "old", "node_path": ("parent", "child"), "node_type": "task"})
    assert summary["name"] == "old"
    assert summary["step_path"] == ["parent", "child"]
