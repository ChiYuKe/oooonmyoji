import numpy as np
import pytest

from autoflow import ScreenTimeout
from autoflow.devices.protocol import DeviceFrame
from autoflow.sdk.testing import Replay
from autoflow.vision.image import frame_to_bgr
from autoflow.vision.paddle import OcrResult
from scripts.英杰试炼.源赖光 import 鬼兵演武 as drill


page = {drill.标题: (322, 55), drill.挑战: (1760, 910)}
win = [page, {}, {drill.继续: (950, 990)}, {drill.奖励: (960, 750)}, page]


def level(text):
    return [OcrResult(text, 0.98, ((170, 740), (250, 740), (250, 770), (170, 770)))]


def test_stop_before_next_challenge():
    game = Replay([page, *win, page], ocr=[level("Lv. 28"), level("Lv.29")])
    assert drill.run(game, 5, 29, 使用经验加成=False) == 1
    assert len(game.taps) == 3


def test_already_above_target():
    game = Replay([page], ocr=[level("LV.31")])
    assert drill.run(game, 2, 30) == 0
    assert not game.taps


def test_target_zero_skips_ocr_and_counts_loss():
    game = Replay([*win, page, {}, {drill.失败: (1100, 300)}, page])
    assert drill.run(game, 2, 0, 使用经验加成=False) == 2
    assert len(game.taps) == 5


def test_default_runs_by_count_without_ocr():
    assert drill.run(Replay(win), 1, 使用经验加成=False) == 1


@pytest.mark.parametrize('target', [30, 40])
def test_current_40_stops_before_challenge(target):
    game = Replay([page], ocr=[level('Lv.40')])
    assert drill.run(game, 2, target) == 0
    assert not game.taps


def test_stop_on_reaching_40_with_attempts_remaining():
    game = Replay([page, *win, page], ocr=[level('Lv.39'), level('Lv.40')])
    assert drill.run(game, 20, 40, 使用经验加成=False) == 1
    assert sum(x > 1700 for x, _ in game.taps) == 1


def test_unreadable_level_never_starts():
    game = Replay([page], ocr=[[], level("Lv.41"), level("18360/25375"), []])
    with pytest.raises(ScreenTimeout, match="鬼兵部等级"):
        drill.run(game, 1, 30)
    assert not game.taps


@pytest.mark.parametrize("count,target", [(0, 30), (2, -1), (2, 41)])
def test_invalid_inputs(count, target):
    with pytest.raises(ValueError):
        drill.run(Replay([]), count, target)


warning = {**page, drill.提醒: (845, 420)}
bonus = {**page, drill.加成: (1238, 86)}


@pytest.mark.parametrize('start_on_warning', [True, False])
def test_disable_exp_skips_panel(start_on_warning):
    frames = [warning, {}, *win[2:]]
    game = Replay(frames if start_on_warning else [page, *frames])
    assert drill.run(game, 1, 0, 使用经验加成=False) == 1
    assert len(game.taps) == (3 if start_on_warning else 4)
    x, y = game.taps[-3]
    assert abs(x - 1130) <= 30 and abs(y - 658) <= 30


def test_disable_exp_checks_level_before_confirming():
    game = Replay([warning, page, page, page], ocr=[level('Lv.30')])
    assert drill.run(game, 1, 30, 使用经验加成=False) == 0
    assert len(game.taps) == 1 and abs(game.taps[0][0] - 790) <= 30


def test_only_inactive_timed_exp_rows():
    image = np.full((1080, 1920, 3), (202, 215, 225), dtype=np.uint8)
    for y in (230, 332, 433, 680):
        image[y-30:y+30, 570:625] = (0, 180, 230) if y == 230 else (244, 190, 126)
        if y != 680:  # 永久经验无红色开关
            image[y-18:y+18, 1160:1290] = (30, 15, 180)
    assert drill._经验开关(image) == [331, 432]
    image[310:355, 1160:1290] = (40, 180, 40)
    assert drill._经验开关(image) == [432]
    image[410:455, 1160:1290] = (40, 180, 40)
    assert drill._经验开关(image) == []


def test_short_panel_and_missing_panel():
    image = np.zeros((1080, 1920, 3), dtype=np.uint8)
    with pytest.raises(ScreenTimeout, match="加成面板"):
        drill._经验开关(image)
    image[390:600, 540:1380] = (120, 180, 225)
    assert drill._经验开关(image) == []


def test_warning_then_both_bonuses_and_one_battle(monkeypatch):
    panels = iter([[332, 433], [433], []])
    monkeypatch.setattr(drill, '_面板', lambda game: next(panels))
    game = Replay([warning, page, page, bonus, *win])
    assert drill.run(game, 1, 0) == 1
    expected = [(790, 658), (1238, 86), (1240, 332), (1240, 433),
                (1510, 575), (1760, 910), (950, 990), (960, 750)]
    for (x, y), (cx, cy) in zip(game.taps, expected, strict=True):
        assert abs(x - cx) <= 30 and abs(y - cy) <= 30


def test_restart_on_warning_no_bonus_confirms_once(monkeypatch):
    monkeypatch.setattr(drill, '_面板', lambda game: [])
    game = Replay([warning, page, page, bonus, page, warning, {}, *win[2:]])
    assert drill.run(game, 1, 0) == 1
    assert len(game.taps) == 7
    assert abs(game.taps[0][0] - 790) <= 30
    assert abs(game.taps[4][0] - 1130) <= 30


@pytest.mark.parametrize('repeat_warning', [False, True])
@pytest.mark.parametrize('gold_only', [False, True])
def test_no_exp_panel_full_replay(gold_only, repeat_warning):
    # 用像素帧走真实面板识别：永久经验有蓝瓶但无开关，限时金币有红开关但无蓝瓶。
    image = np.zeros((1080, 1920, 3), dtype=np.uint8)
    image[320:680, 540:1380] = (195, 215, 225)
    image[465:660, 550:1370] = (100, 175, 230)
    image[570:630, 570:625] = (244, 190, 126)
    if gold_only:
        image[350:410, 570:625] = (0, 180, 230)
        image[360:400, 1160:1290] = (30, 15, 180)
    panel = DeviceFrame(1920, 1080, image)
    retry = [warning, {}] if repeat_warning else [{}]
    # 映射帧不刷新 Replay 的像素缓存；用明亮的挑战页作为下一帧。
    bright = _page_pixels()
    game = Replay([page, bonus, panel, bright, *retry, *win[2:], *win])
    assert drill.run(game, 2, 0) == 2
    assert any('未发现需要开启' in entry['message'] for entry in game.device.logs)
    expected = [(1238, 86), (1510, 575), (1760, 910)]
    if repeat_warning:
        expected.append((1130, 658))
    expected.extend([(950, 990), (960, 750), (1760, 910), (950, 990), (960, 750)])
    for (x, y), (cx, cy) in zip(game.taps, expected, strict=True):
        assert abs(x - cx) <= 30 and abs(y - cy) <= 30


def _page_pixels(*, dim=False, panel=False):
    from pathlib import Path

    import cv2

    image = np.zeros((1080, 1920, 3), dtype=np.uint8)
    for target, (x, y) in {**page, drill.加成: (1238, 86)}.items():
        path = Path(__file__).resolve().parents[1] / target.template
        tile = cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
        h, w = tile.shape[:2]
        image[y-h//2:y-h//2+h, x-w//2:x-w//2+w] = tile
    if dim:
        image //= 3
    if panel:
        image[320:680, 540:1380] = (195, 215, 225)
        image[570:630, 570:625] = (244, 190, 126)
    return DeviceFrame(1920, 1080, image)


@pytest.mark.parametrize('stuck', [False, True])
def test_skip_exp_for_rest_of_run_only(monkeypatch, stuck):
    monkeypatch.setattr(drill, '_面板', lambda game: [332] if stuck else [])
    for _ in range(2):
        game = Replay([page, bonus, page, warning, {}, *win[2:],
                       page, warning, {}, *win[2:]])
        assert drill.run(game, 2, 0) == 2
        assert sum(abs(x-1238) <= 30 and abs(y-86) <= 30 for x, y in game.taps) == 1
        assert sum(abs(x-1240) <= 30 and abs(y-332) <= 30 for x, y in game.taps) == (3 if stuck else 0)
        assert sum(abs(x-1130) <= 30 for x, _ in game.taps) == 2


def test_recover_missed_challenge_and_delayed_reward():
    game = Replay([page] * 7 + [{}, win[2]] + [{}] * 25 + [win[3], page])
    assert drill.run(game, 1, 0, 使用经验加成=False) == 1
    assert len(game.taps) == 4
    assert sum(x > 1700 for x, _ in game.taps) == 2


def test_retry_limit_on_unchanged_page():
    game = Replay([page])
    with pytest.raises(ScreenTimeout, match='无法开始挑战'):
        drill.run(game, 1, 0, 使用经验加成=False)
    assert len(game.taps) == 3


def test_battle_return_without_reward_is_not_retried():
    game = Replay([page, {drill.战斗: (290, 164)}, {}, page, *win])
    assert drill.run(game, 2, 0, 使用经验加成=False) == 2
    assert sum(x > 1700 for x, _ in game.taps) == 2


def test_existing_battle_waits_for_reward_without_starting_again():
    game = Replay([{drill.战斗: (290, 164)}, {}, *win[2:]])
    assert drill.run(game, 1, 0) == 1
    assert len(game.taps) == 2
    assert all(x < 1100 for x, _ in game.taps)


def test_recover_open_panel_and_previous_reward():
    game = Replay([win[3], _page_pixels(dim=True, panel=True), _page_pixels(), *win[1:]])
    assert drill.run(game, 1, 0, 使用经验加成=False) == 1
    assert len(game.taps) == 5
    assert abs(game.taps[1][0] - 1510) <= 30
    assert sum(x > 1700 for x, _ in game.taps) == 1


@pytest.mark.parametrize('unknown', [{}, {drill.挑战: (1760, 910)}, _page_pixels(dim=True)])
def test_unknown_or_covered_page_never_tapped(unknown):
    game = Replay([unknown])
    with pytest.raises(ScreenTimeout, match='未能返回'):
        drill.run(game, 1, 0)
    assert not game.taps


def test_uncertain_battle_result_never_restarts():
    game = Replay([page] + [{}] * 20 + [page])
    with pytest.raises(ScreenTimeout, match='无法确认上次战斗结果'):
        drill.run(game, 1, 0, 使用经验加成=False)
    assert len(game.taps) == 1


def test_unknown_light_dialog_is_not_bonus():
    frame = _page_pixels(dim=True)
    image = frame_to_bgr(frame).copy()
    image[320:680, 540:1380] = (195, 215, 225)
    game = Replay([DeviceFrame(1920, 1080, image)])
    assert drill._观察(game) is None
    assert not game.taps


def test_frozen_reward_stops_without_launching_again():
    game = Replay([page, win[3]])
    with pytest.raises(ScreenTimeout, match='未能返回'):
        drill.run(game, 1, 0, 使用经验加成=False)
    assert len(game.taps) == 6
    assert sum(x > 1700 for x, _ in game.taps) == 1


def test_enable_exp_without_warning_before_first_challenge():
    def panel(remaining):
        image = frame_to_bgr(_page_pixels(dim=True, panel=True)).copy()
        for y in (332, 433):
            image[y-30:y+30, 570:625] = (244, 190, 126)
            image[y-18:y+18, 1160:1290] = (30, 15, 180) if y in remaining else (40, 180, 40)
        return DeviceFrame(1920, 1080, image)

    bright = _page_pixels()
    game = Replay([bright, bright, bright, panel([332, 433]), panel([433]), panel([]),
                   bright, *win[1:], page, *win], ocr=[level('Lv.28'), level('Lv.29')])
    assert drill.run(game, 2, 40) == 2
    expected = [(1238, 86), (1240, 332), (1240, 432), (1510, 575), (1760, 910)]
    for (x, y), (cx, cy) in zip(game.taps[:5], expected, strict=True):
        assert abs(x-cx) <= 30 and abs(y-cy) <= 30
    assert len(game.taps) == 10
    assert sum('已开启一项' in item['message'] for item in game.device.logs) == 2


def test_reached_target_with_warning_never_enables_exp():
    game = Replay([warning, page, page, page], ocr=[level('Lv.40')])
    assert drill.run(game, 2000, 40) == 0
    assert len(game.taps) == 1 and abs(game.taps[0][0] - 790) <= 30


def test_retry_exp_entry_only_on_uncovered_page():
    bright = _page_pixels()
    game = Replay([bright] * 5 + [_page_pixels(dim=True, panel=True), bright, *win[1:]])
    assert drill.run(game, 1) == 1
    assert all(abs(x-1238) <= 30 and abs(y-86) <= 30 for x, y in game.taps[:2])
    assert len(game.taps) == 6
