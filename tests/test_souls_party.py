import cv2
import numpy as np
import pytest

from scripts import 御魂, _navigation as nav
from scripts import _party, _souls
from scripts._souls import _匹配, 文件
from src.oooonmyoji.sdk.testing import Replay
from autoflow.vision.ocr import OcrResult


def test_souls_ready_before_rewards():
    room = {"room": (230, 60), "challenge": (1836, 952)}
    ready = {"battle": (95, 635), "ready": (1757, 880)}
    reward = {"souls_reward": (960, 1030)}
    game = Replay([room, room, room, room, ready, ready, ready, reward, reward, reward, reward, room], count=3)
    assert 御魂.run(game, 轮数=1) == 1
    assert len(game.taps) == 3
    assert abs(game.taps[1][0] - 1757) <= 8


def _difficulty(label, y):
    return [OcrResult(label, 0.99, ((920, y-20), (1000, y-20), (1000, y+20), (920, y+20)))]


def test_create_team_selects_requested_difficulty():
    floor = {"souls_floor": (1500, 900), "challenge": (1780, 950)}
    lobby = {"create_team": (1500, 880)}
    dialog = {"create_confirm": (1320, 875), "souls_private": (1200, 760)}
    room = {"room": (230, 60), "challenge": (1830, 950)}
    game = Replay(
        [floor, floor, lobby, lobby, lobby] + [dialog] * 7 + [room, room],
        ocr=[_difficulty("壹层", y) for y in (315, 452, 452)],
    )
    _party.回到房间(game, "souls_reward", True, "1层")
    assert len(game.taps) == 3
    assert game.swipes == [(960, 384, 960, 521, 750)]
    assert game.taps[2] == pytest.approx((1320, 875), abs=10)
    assert any("创建队伍页已确认难度 壹层" in item["message"] for item in game.device.logs)


def test_sorrow_wheel_test_never_creates_team():
    dialog = {"create_confirm": (1320, 875), "souls_private": (1200, 760)}
    game = Replay([dialog], ocr=[_difficulty("悲鸣", 317) + _difficulty("虚无8", 452),
                                _difficulty("悲鸣", 458), _difficulty("悲鸣", 458)])
    assert 御魂.run(game, 目标副本="悲鸣", 仅测试选层=True) == 0
    assert len(game.swipes) == 1 and not game.taps


def test_sorrow_off_center_never_confirms():
    from autoflow import ScreenTimeout
    dialog = {"create_confirm": (1320, 875), "souls_private": (1200, 760)}
    game = Replay([dialog], ocr=[_difficulty("悲鸣", 317)] * 14)
    with pytest.raises(ScreenTimeout, match="已停止创建"):
        _party.回到房间(game, "souls_reward", True, "悲鸣")
    assert not game.taps


def test_wait_for_slot_before_inviting(monkeypatch):
    loading = {"room": (230, 60), "challenge": (1830, 950)}
    with_slot = {**loading, "duo_slot": (960, 381)}
    calls = []
    monkeypatch.setattr(_party, "邀请本组", lambda game, slot: calls.append(slot))
    game = Replay([loading, loading, with_slot, with_slot, loading])
    _party.等待满队(game, 2, [], 识别队员=True)
    assert calls == ["duo_slot"]
    assert game.elapsed >= 0.9


def test_souls_member_waits_in_courtyard():
    invite = {"accept": (210, 383)}
    room = {"room": (230, 60)}
    reward = {"souls_reward": (960, 1030)}
    game = Replay([{"souls_home": (690, 1000)}] * 2 + [invite, invite, room, reward, reward, reward, room], index=1, count=3)
    assert 御魂.run(game, 轮数=1) == 1
    assert len(game.taps) == 2
    for (x, y), (cx, cy) in zip(game.taps, [(210, 383), (960, 1030)]):
        assert abs(x - cx) <= 8 and abs(y - cy) <= 8
    assert 0.8 <= game.elapsed <= 1.61


def test_souls_member_waits_in_new_courtyard():
    new_home = {}
    explore_text = [OcrResult("探索", 0.99, ((1050, 340), (1110, 340), (1110, 400), (1050, 400)))]
    invite = {"accept": (210, 383)}
    room = {"room": (230, 60)}
    reward = {"souls_reward": (960, 1030)}
    game = Replay(
        [new_home, new_home, invite, invite, room, reward, reward, reward, room],
        ocr=[explore_text for _ in range(4)],
        index=1,
        count=3,
    )
    assert 御魂.run(game, 轮数=1) == 1
    assert len(game.taps) == 2
    for (x, y), (cx, cy) in zip(game.taps, [(210, 383), (960, 1030)]):
        assert abs(x - cx) <= 8 and abs(y - cy) <= 8


def test_new_courtyard_registration_retries_transient_ocr_miss(monkeypatch):
    results = iter([None, None, "庭院"])
    calls = []

    def recognize(frame):
        calls.append(frame)
        return next(results, None)

    class FakeFrame:
        def first(self, *targets):
            return None

        def find(self, target):
            return None

        def bgr(self):
            return np.zeros((1080, 1920, 3), dtype=np.uint8)

    class FakeGame:
        index = 1

        def __init__(self):
            self.shared = {}
            self.logs = []

        def frame(self):
            return FakeFrame()

        def visible(self, target):
            return False

        def sleep(self, seconds):
            pass

        def log(self, message, **fields):
            self.logs.append(message)

        def share(self, key, data):
            self.shared[key] = data

    monkeypatch.setattr(_souls, "识别画面", recognize)
    monkeypatch.setattr(
        _souls,
        "_清理昵称",
        lambda avatar, mask: (avatar, np.zeros((31, 5), dtype=np.float32)),
    )
    game = FakeGame()
    _souls.登记(game)
    assert len(calls) == 3
    assert "souls-1.npz" in game.shared
    assert game.logs[-1] == "已登记本轮队员，等待队长邀请"


def test_party_identity_scoped_to_launch(tmp_path):
    game = Replay([], index=1, count=3)
    game.context.signals_dir = tmp_path
    game.context.group_id = "one"
    first = 文件(game, 1)
    game.context.group_id = "two"
    assert first != 文件(game, 1)


def test_require_unique_avatar_and_name():
    rng = np.random.default_rng(42)
    avatar = rng.integers(0, 256, (79, 84, 3), dtype=np.uint8)
    name = rng.integers(0, 2, (31, 110)).astype(np.float32)
    panel = np.full((1080, 1920, 3), 230, dtype=np.uint8)
    face = cv2.resize(avatar, None, fx=0.63, fy=0.63, interpolation=cv2.INTER_AREA)
    panel[305 : 305 + len(face), 560 : 560 + face.shape[1]] = face
    assert _匹配(panel, avatar, name) is None
    text = cv2.resize(name, None, fx=1.1, fy=1.1)
    panel[306 : 306 + len(text), 669 : 669 + text.shape[1]] = (230 - text[..., None] * 200).astype(np.uint8)
    assert _匹配(panel, avatar, name) is not None
    panel[:, 960:1394] = panel[:, 526:960]
    assert _匹配(panel, avatar, name) is None


def test_guest_nickname_glare_is_not_part_of_name():
    from scripts._souls import _清理昵称

    avatar = np.zeros((79, 84, 3), np.uint8)
    mask = np.zeros((31, 225), bool)
    mask[5:25, 4:180:5] = True
    mask[:8, 181:195] = True
    mask[:, 199:] = True
    _, cleaned = _清理昵称(avatar, mask)
    assert cleaned.shape == (31, 180)
    assert cleaned.sum() == 720


def test_rejoin_before_reinvite_does_not_tap_slot():
    from scripts._party import 等待满队

    full = {"room": (230, 60), "challenge": (1836, 952)}
    empty = {**full, "trio_slot": (960, 381)}
    game = Replay([empty] * 8 + [full, full], count=3)
    等待满队(game, 3, ["", ""], True, 续局=True)
    assert not game.taps
    assert game.elapsed < 3


def test_rejoin_during_slot_click_is_not_a_timeout():
    from scripts._souls import _打开邀请

    full = {"room": (230, 60), "challenge": (1836, 952)}
    empty = {**full, "trio_slot": (960, 381)}
    game = Replay([empty, empty, full, full], count=3)
    assert not _打开邀请(game, "trio_slot")
    assert len(game.taps) == 1
    assert game.elapsed < 2


def test_invite_dialog_has_priority_over_room():
    from scripts._souls import _打开邀请

    room = {"room": (230, 60), "challenge": (1836, 952)}
    empty = {**room, "duo_slot": (960, 381)}
    game = Replay([empty, empty, room, {**room, "souls_invite": (750, 864)}], count=2)
    assert _打开邀请(game, "duo_slot")
    assert len(game.taps) == 1


def test_solo_souls_skips_party_and_returns_to_floor():
    floor = {"souls_floor": (1510, 940), "challenge": (1780, 950)}
    battle = {"battle": (95, 635)}
    reward = {"souls_reward": (960, 1030)}
    selected = {**floor, nav.大蛇标签: (68, 240), nav.御魂标题: (250, 58),
                nav.悲鸣选中: (220, 826), nav.巫女大蛇: (1530, 212)}
    game = Replay([selected] * 4 + [floor, floor, battle, reward, reward, reward, floor] * 2, count=1)
    assert 御魂.run(game, 轮数=2) == 2
    assert len(game.taps) == 4
