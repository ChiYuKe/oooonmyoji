"""UI action tests: no real devices or OCR models required."""
from unittest.mock import Mock

import cv2
import numpy as np
import pytest

from src.oooonmyoji.devices.coordinates import CoordinateMapper
from src.oooonmyoji.exceptions import OcrError
from src.oooonmyoji.runtime.session import DeviceSession
from src.oooonmyoji.sdk import CancelledError, Game, ScreenTimeout, ScriptTimeoutError
from src.oooonmyoji.sdk.testing import Replay
from src.oooonmyoji.vision.ocr import OcrResult


def hit(text="挑战", score=0.95):
    return OcrResult(text, score, ((10, 20), (30, 20), (30, 30), (10, 30)))


@pytest.mark.parametrize("opts", [{}, dict(random_offset=8, random_interval=(0.2, 0.6))])
def test_randomized_taps_include_wait_and_stay_on_screen(monkeypatch, opts):
    game = Replay([{'target': (1919, 1079)}], ocr=[[hit()]])
    monkeypatch.setattr('src.oooonmyoji.sdk.game.random.randint', lambda lo, hi: hi)
    monkeypatch.setattr('src.oooonmyoji.sdk.game.random.uniform', lambda lo, hi: (lo + hi) / 2)
    game.tap(1, 0, **opts)
    game.click('target', page=True, **opts)
    game.click_text('挑战', **opts)
    assert game.taps == [(9, 8), (1919, 1079), (28, 33)]
    assert game.elapsed == pytest.approx(1.6)  # 3 × 0.4 + page wait
    game.tap(33, 44, random_offset=0, random_interval=(0, 0))
    assert game.taps[-1] == (33, 44)
    assert game.elapsed == pytest.approx(1.6)


def test_random_delay_interruptible_and_only_after_match():
    game = Replay([{}])
    assert not game.click('missing', optional=True, random_interval=(1, 1))
    assert game.elapsed == 0
    with pytest.raises(ScriptTimeoutError):
        with game.step('等待', timeout=0.1):
            game.tap(1, 2, random_interval=(1, 1))
    assert not game.taps


@pytest.mark.parametrize('offset, interval', [(-1, (0, 0)), (1.5, (0, 0)), (True, (0, 0)),
    (0, (-1, 1)), (0, (2, 1)), (0, (0, float('nan'))), (0, (0, 61)), (0, (1,))])
def test_invalid_randomization_does_not_click(offset, interval):
    game = Replay([{}])
    with pytest.raises(ValueError):
        game.tap(1, 2, random_offset=offset, random_interval=interval)
    assert not game.taps


def test_click_text_only_taps_once_after_unique_complete_match():
    game = Replay([{}], ocr=[[hit("挑战者")], [hit(score=0.79)], [hit(), hit()], [hit(" 挑战 ")]])
    assert game.click_text(" 挑战 ", random_offset=0, random_interval=(0, 0)) is True
    assert game.taps == [(20, 25)]
    assert game.elapsed == pytest.approx(0.9)


def test_click_text_uses_recovered_frame_and_never_acts_on_late_results():
    game = Replay([{"popup": (1, 2)}, {}], ocr=[[hit()]])
    game.on_screen("popup", lambda match: game.tap(match.x, match.y, random_offset=0))
    with pytest.raises(ScreenTimeout):
        game.click_text("挑战", timeout=0.1)
    assert game.taps == [(1, 2)]
    assert game.device.captures == 2


def test_text_timeout_and_cancellation_during_recognition():
    game = Replay([{}], ocr=[[hit(), hit()]])
    with pytest.raises(ScreenTimeout):
        game.click_text("挑战", timeout=0.1)
    assert game.elapsed == pytest.approx(0.1)
    with pytest.raises(ScriptTimeoutError):
        with game.step("ocr", timeout=0.2):
            game.click_text("挑战", timeout=300)
    game.device.ocr = lambda **_: (game.cancel(), [hit()])[1]
    with pytest.raises(CancelledError):
        game.click_text("挑战")
    assert not game.taps


@pytest.mark.parametrize("text, timeout", [("  ", 10), (None, 10), ("挑战", -1), ("挑战", float('nan')), ("挑战", True)])
def test_invalid_text_or_timeout(text, timeout):
    with pytest.raises(ValueError):
        Replay([{}]).click_text(text, timeout=timeout)


def test_local_screenshot_ocr_maps_roi_caches_last_frame_and_closes(tmp_path, monkeypatch):
    path = tmp_path / '截图.png'
    path.write_bytes(cv2.imencode('.png', np.zeros((540, 960, 3), np.uint8))[1].tobytes())
    engine = Mock()
    engine.recognize.return_value = [hit()]
    monkeypatch.setattr('src.oooonmyoji.sdk.testing.PaddleOcrEngine', Mock(return_value=engine))
    game = Replay([path])
    assert game.text('挑战', (200, 100, 300, 150)) == (240, 150)
    assert engine.recognize.call_args.args[0].shape == (75, 150, 3)
    assert game.click_text('挑战', random_offset=0)
    assert game.taps == [(40, 50)]
    with pytest.raises(ScreenTimeout):
        game.click_text('离开', timeout=1)
    assert engine.recognize.call_count == 2
    game.close()
    game.close()
    engine.close.assert_called_once()


def test_replay_reports_missing_engine_instead_of_timeout(tmp_path, monkeypatch):
    path = tmp_path / 'frame.png'
    path.write_bytes(cv2.imencode('.png', np.zeros((540, 960, 3), np.uint8))[1].tobytes())
    monkeypatch.setattr('src.oooonmyoji.sdk.testing.PaddleOcrEngine', Mock(side_effect=ImportError('missing model')))
    with pytest.raises(OcrError, match='missing model'):
        Replay([path]).click_text('挑战')
    with pytest.raises(OcrError, match='模拟识别结果'):
        Replay([{}]).click_text('挑战')


def test_swipe_tracks_duration_cancellation_and_deadline():
    game = Replay([{}])
    game.swipe(100, 200, 800, 500)
    assert game.swipes == [(100, 200, 800, 500, 500)]
    assert game.elapsed == 0.5
    with pytest.raises(ScriptTimeoutError):
        with game.step('swipe', timeout=0.1):
            game.swipe(0, 0, 30, 40, 5000)
    game.cancel()
    with pytest.raises(CancelledError):
        game.swipe(1, 1, 10, 20, 100)
    assert len(game.swipes) == 2


@pytest.mark.parametrize('args', [(-1, 0, 100, 300), (0, 0, 1920, 10), (5, 0, 0, 1080), (False, 3, 4, 5),
                                   (4.5, 3, 4, 5), (1, 1, 2, 2, 99), (1, 1, 2, 2, 5001)])
def test_swipe_invalid_parameters(args):
    game = Replay([{}])
    with pytest.raises(ValueError):
        game.swipe(*args)
    assert not game.swipes


def test_device_session_maps_once_for_swipe_and_ocr_tap(tmp_path):
    backend = Mock()
    context = DeviceSession(device=backend, mapper=CoordinateMapper(1920, 1080, 960, 540), template_matcher=Mock(),
                            ocr_engine=None, artifact_dir=tmp_path, template_root=tmp_path, logger=Mock())
    context.ocr = Mock(return_value=[hit()])
    game = Game(context)
    game.swipe(100, 200, 1800, 900, 100)
    backend.swipe.assert_called_once_with(50, 100, 900, 450, duration_ms=100)
    game.click_text('挑战', random_offset=0, random_interval=(0, 0))
    context.ocr.assert_called_once_with(roi=(0, 0, 1920, 1080))
    backend.tap.assert_called_once_with(20, 25, hold_ms=0)
