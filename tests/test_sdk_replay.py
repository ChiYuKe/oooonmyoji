"""Public SDK guarantees, using only generated test data."""

import json
from unittest.mock import Mock

import cv2
import numpy as np
import pytest

from src.oooonmyoji import script_cli as cli
from autoflow.runtime.scripts import invoke, read_script
from autoflow import CancelledError, RecoveryError, ScreenTimeout, ScriptTimeoutError
from src.oooonmyoji.sdk.testing import Replay
from autoflow.vision.paddle import OcrResult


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
        "from autoflow import Image\ndef run(game):\n"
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


def test_frame_bgr_ocr_and_game_key_and_group_id():
    from autoflow.devices.protocol import DeviceFrame
    from autoflow.exceptions import VisionError

    # 映射帧无像素但支持脚本化 OCR 与按键记录
    text_a = OcrResult("Lv.28", 0.96, ((10, 10), (40, 10), (40, 30), (10, 30)))
    text_b = OcrResult("Lv.29", 0.97, ((10, 10), (40, 10), (40, 30), (10, 30)))
    replay = Replay([{"ok": (10, 10)}], ocr=[[text_a], [text_b]])
    frame = replay.frame()
    assert not frame.has_pixels()
    with pytest.raises(VisionError):
        frame.bgr()
    assert frame.ocr((0, 0, 100, 50)) == [text_a]
    assert frame.ocr((0, 0, 100, 50)) == [text_a]  # 同一帧命中缓存
    assert replay.frame().ocr((0, 0, 100, 50)) == [text_b]  # 下一帧推进 OCR 队列

    replay.key("BACK")
    assert replay.keys == ["BACK"]
    with pytest.raises(ValueError):
        replay.key("   ")

    assert replay.group_id == ""
    replay.device.group_id = "grp-42"
    assert replay.group_id == "grp-42"

    # 像素帧支持参考分辨率缩放和原始分辨率访问
    small = np.full((540, 960, 3), 120, dtype=np.uint8)
    pixel_replay = Replay([DeviceFrame(960, 540, small)])
    pframe = pixel_replay.frame()
    assert pframe.has_pixels()
    assert pframe.bgr().shape == (1080, 1920, 3)
    assert pframe.bgr(reference=False).shape == (540, 960, 3)
    assert pframe.bgr() is pframe.bgr()


def test_mumu_swipe_rejects_adb_resolution_mismatch():
    from autoflow.devices.mumu import MumuDevice
    from autoflow.exceptions import DeviceInputError

    device = MumuDevice.__new__(MumuDevice)
    device.adb_serial = "127.0.0.1:16384"
    device.adb_path = None
    device.instance_id = "mumu-0"
    device.width = 1920
    device.height = 1080
    device._adb_input = Mock(width=1280, height=720)
    with pytest.raises(DeviceInputError, match="分辨率不一致"):
        device.swipe(100, 200, 100, 400, 300)
    device._adb_input.swipe.assert_not_called()

    device._adb_input = Mock(width=1920, height=1080)
    device.swipe(100, 200, 100, 400, 300)
    device._adb_input.swipe.assert_called_once_with(100, 200, 100, 400, 300)


def test_asymmetric_random_offset_and_click_offset():
    replay = Replay([{"dialog": (800, 400)}, {}])
    assert replay.click("dialog", offset=(120, -50), random_offset=(30, 5), random_interval=(0, 0))
    assert len(replay.taps) == 1
    x, y = replay.taps[0]
    assert abs(x - 920) <= 30 and abs(y - 350) <= 5
    for bad in [(-1, 5), (5,), (True, 5)]:
        with pytest.raises(ValueError):
            replay.tap(100, 100, random_offset=bad, random_interval=(0, 0))  # type: ignore[arg-type]


def test_wait_stable_frames():
    replay = Replay([{"a": (1, 1)}, {}, {"a": (2, 2)}, {"b": (3, 3)}, {"b": (4, 4)}])
    hit = replay.wait("a", "b", timeout=5, interval=0.1, stable=2)
    assert hit.target == "b" and (hit.x, hit.y) == (4, 4)
    assert replay.device.captures == 5

    unstable = Replay([{"a": (1, 1)}, {}, {"a": (1, 1)}, {}])
    with pytest.raises(ScreenTimeout):
        unstable.wait("a", timeout=0.3, interval=0.1, stable=2)


def test_group_shared_data_memory_and_disk(tmp_path):
    replay = Replay([])
    replay.device.group_id = "g1"
    assert replay.read_shared("token") is None
    replay.share("token", b"hello")
    assert replay.read_shared("token") == b"hello"
    replay.clear_shared("token")
    assert replay.read_shared("token") is None

    replay.device.signals_dir = tmp_path
    replay.share("item.bin", b"\x01\x02")
    assert replay.shared_file("item.bin").read_bytes() == b"\x01\x02"
    assert replay.read_shared("item.bin") == b"\x01\x02"
    replay.clear_shared("item.bin")
    assert not replay.shared_file("item.bin").exists()
    with pytest.raises(ValueError):
        replay.share("../escape", b"x")
