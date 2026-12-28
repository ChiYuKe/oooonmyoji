"""Public SDK guarantees, using only generated test data."""

import json
from unittest.mock import Mock

import cv2
import numpy as np
import pytest

from src.oooonmyoji import script_cli as cli
from src.oooonmyoji.runtime.scripts import invoke, read_script
from src.oooonmyoji.sdk import CancelledError, RecoveryError, ScreenTimeout, ScriptTimeoutError
from src.oooonmyoji.sdk.testing import Replay
from src.oooonmyoji.vision.ocr import OcrResult


def test_priority_then_recapture_never_uses_underlying_stale_coordinates():
    replay = Replay(
        [
            {"popup": (2, 3), "retry": (8, 9), "target": (4, 5)},
            {"popup": (6, 7)},
            {"target": (10, 11)},
            {"done": (0, 0)},
        ]
    )
    for key, priority in [("popup", 1), ("retry", 10)]:
        replay.on_screen(key, lambda hit: replay.tap(hit.x, hit.y, random_offset=0), priority=priority)
    with replay.step("outer"):
        assert replay.click("target", until="done", random_offset=0)
    assert replay.taps == [(8, 9), (6, 7), (10, 11)]
    assert replay.device.captures == 4
    assert replay.steps[0]["step_path"] == ["py_1", "py_2"]
    assert replay.steps[-1]["status"] == "succeeded"


def test_handlers_can_call_sdk_without_reentry_and_can_be_removed():
    replay = Replay([{"popup": (2, 3)}, {"popup": (4, 5)}, {}, {"popup": (6, 7)}])
    remove = replay.on_screen("popup", lambda hit: replay.click(hit.target, random_offset=0), limit=1)
    with pytest.raises(RecoveryError):
        replay.frame()
    remove()
    remove()
    assert replay.visible("popup")
    assert replay.taps == [(4, 5)]


def test_interrupt_limit_is_bounded_even_when_two_targets_alternate():
    replay = Replay([{"a": (1, 1)}, {"b": (2, 2)}, {"a": (3, 3)}])
    for key in ("a", "b"):
        replay.on_screen(key, lambda hit: replay.tap(hit.x, hit.y, random_offset=0), limit=1)
    with pytest.raises(RecoveryError):
        replay.wait("complete")
    assert replay.taps == [(1, 1), (2, 2)]


def test_deadlines_are_nested_and_virtual_time_does_not_block():
    replay = Replay([{}])
    with pytest.raises(ScriptTimeoutError, match="outer.*inner"):
        with replay.step("outer", timeout=4):
            with replay.step("inner", timeout=30):
                replay.sleep(100)
    assert replay.elapsed == pytest.approx(4)
    assert replay.steps[0]["breadcrumb"] == "outer → inner"
    assert replay.steps[0]["duration_ms"] == 4000
    with pytest.raises(ScreenTimeout):
        replay.wait("missing", timeout=15)
    assert replay.elapsed == pytest.approx(19)
    replay.cancel()
    with pytest.raises(CancelledError):
        replay.tap(1, 2)
    assert not replay.taps


def test_no_repeat_after_button_consumed_and_destination_missing():
    replay = Replay([{"go": (13, 15)}, {}])
    with pytest.raises(ScreenTimeout):
        replay.click("go", until="done", timeout=3, attempts=5, random_offset=0)
    assert replay.taps == [(13, 15)]


def test_replay_ocr_duplicate_and_unique_text():
    text = OcrResult("name", 0.95, ((1, 1), (7, 1), (7, 5), (1, 5)))
    replay = Replay([{}], ocr=[[text, text], [text]])
    assert replay.text("name", (0, 0, 20, 20)) is None
    assert replay.text("name", (0, 0, 20, 20)) == (4, 3)


def test_replay_step_reports_source_of_failure(tmp_path):
    folder = tmp_path / "scripts"
    folder.mkdir()
    path = folder / "example.py"
    path.write_text("def run(game):\n    with game.step('failed step'):\n        game.wait('x', timeout=0)\n", encoding="utf8")
    replay = Replay([{}], root=tmp_path)
    with pytest.raises(ScreenTimeout):
        invoke(read_script(tmp_path, path.name), replay, {})
    assert replay.steps[0]["source"] == {"file": "scripts/example.py", "line": 3, "function": "run"}


def test_cli_replay_uses_real_matcher_without_supervisor(tmp_path, monkeypatch, capsys):
    from src.oooonmyoji.runtime import supervisor
    monkeypatch.setattr(supervisor, "Supervisor", Mock(side_effect=AssertionError("device startup")))
    scripts = tmp_path / "scripts"
    scripts.mkdir()
    (scripts / "demo.py").write_text(
        "from src.oooonmyoji.sdk import Image\ndef run(game):\n"
        '    with game.step("demo"):\n'
        '        return game.click(Image("tile.png", (90, 180, 100, 90)), attempts=1, random_offset=0)\n',
        encoding="utf8",
    )
    frames = tmp_path / "frames"
    frames.mkdir()
    tile = np.random.default_rng(3).integers(0, 255, (20, 40, 3), dtype=np.uint8)
    (tmp_path / "tile.png").write_bytes(cv2.imencode(".png", tile)[1].tobytes())
    pixels = np.zeros((1080, 1920, 3), dtype=np.uint8)
    (frames / "02.png").write_bytes(cv2.imencode(".png", pixels)[1].tobytes())
    pixels[200:220, 100:140] = tile
    (frames / "01.png").write_bytes(cv2.imencode(".png", pixels)[1].tobytes())
    args = ["--config", str(tmp_path / "config.json"), "run-script", "demo.py", "--replay", str(frames)]
    assert cli.main(args) == 0
    result = json.loads(capsys.readouterr().out)
    assert result["status"] == "succeeded"
    assert result["captures"] == 2
    assert result["taps"] == [[120, 210]]
    assert result["steps"][0]["name"] == "demo"
    (frames / "02.png").write_bytes((frames / "01.png").read_bytes())
    assert cli.main(args) == 1
    failure = json.loads(capsys.readouterr().out)
    assert failure["status"] == "failed"
    assert failure["taps"] == [[120, 210]]
    assert failure["steps"][0]["source"]["line"] == 4
    supervisor.Supervisor.assert_not_called()


def test_ocr_interruption_uses_recovered_frame():
    text = OcrResult("ok", 0.99, ((10, 10), (20, 10), (20, 20), (10, 20)))
    replay = Replay([{"popup": (20, 30)}, {}], ocr=[[text]])
    replay.on_screen("popup", lambda hit: replay.tap(hit.x, hit.y, random_offset=0))
    assert replay.text("ok", (0, 0, 30, 30)) == (15, 15)
    assert replay.taps == [(20, 30)]
    assert replay.device.captures == 2


def test_failed_library_load_is_atomic(tmp_path):
    directory = tmp_path / "assets" / "screens"
    directory.mkdir(parents=True)
    (directory / "test.json").write_text(
        json.dumps(
            {
                "good": {"template": "valid.png"},
                "broken": {"template": "bad.png", "roi": [1, 2, 3, -1]},
            }
        )
    )
    replay = Replay([{}], root=tmp_path)
    with pytest.raises(ValueError, match="broken"):
        replay.load("test")
    assert replay.images == {}
