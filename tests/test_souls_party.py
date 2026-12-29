import cv2
import numpy as np

from scripts import 御魂, _navigation as nav
from scripts._souls import _匹配, 文件
from src.oooonmyoji.sdk.testing import Replay


def test_souls_ready_before_rewards():
    room = {"room": (230, 60), "challenge": (1836, 952)}
    ready = {"battle": (95, 635), "ready": (1757, 880)}
    reward = {"souls_reward": (960, 1030)}
    game = Replay([room, room, room, room, ready, ready, ready, reward, reward, reward, reward, room], count=3)
    assert 御魂.run(game, 轮数=1) == 1
    assert len(game.taps) == 3
    assert abs(game.taps[1][0] - 1757) <= 8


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
