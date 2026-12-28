import pytest

from scripts import 结界突破 as realm
from src.oooonmyoji.sdk import ScreenTimeout
from src.oooonmyoji.sdk.testing import Replay



def grid(left):
    return {realm.面板: (1, 1), **{s: (2, 2) for i, s in enumerate(realm.破印) if i not in left}}


@pytest.mark.parametrize("start,pages,tickets", [(8, 2, None), (1, 1, None), (1, 1, 1), (9, 1, 10)])
def test_clear(start, pages, tickets, monkeypatch):
    left = list(range(start))
    frames = [grid(left)] * 2
    expected = []
    for page in range(pages):
        while left:
            retreats = 4 if len(left) == 1 else 0
            for n in range(retreats + 1):
                if n == 0:
                    expected.append(realm.卡位[left[0]])
                    frames.append({realm.进攻: (900, 800)})
                else:
                    frames.extend([{realm.再次挑战: (1295, 773)}, {realm.战斗返回: (54, 48)}])
                if n < retreats:
                    frames.extend([{realm.战斗返回: (54, 48)}] * 2)
                    frames.extend([{realm.退出提示: (960, 475), realm.确定: (1131, 660)}] * 2)
                    frames.append({realm.失败: (1250, 290)})
                else:
                    left.pop(0)
                    frames.extend([{realm.继续: (950, 980)}] * 2 + [grid(left or range(9))] * 2)
        left = list(range(9))
    if tickets == 10:
        frames.extend([{realm.进攻: (900, 800)}, {realm.继续: (950, 980)}] + [grid(range(1, 9))] * 2)
        expected.append(realm.卡位[0])
    if tickets:
        assert len(expected) == tickets
        frames[-1][realm.无票] = (1760, 51)
    count = pages * 4
    game = Replay(frames)
    keys = []
    monkeypatch.setattr(game.context, "key", keys.append, raising=False)
    assert realm.run(game, 30 if tickets else pages) == pages
    if tickets:
        assert "没有票" in game.device.logs[-1]["message"]
    assert sum(abs(x - 1295) <= 16 and abs(y - 773) <= 14 for x, y in game.taps) == count
    assert keys == ["BACK"] * count
    assert sum(abs(x - 1131) <= 18 and abs(y - 660) <= 9 for x, y in game.taps) == count
    cards = [(x, y) for x, y in game.taps if any(abs(x-a) <= 21 and abs(y-b) <= 13 for a,b in realm.卡位)]
    assert len(cards) == len(expected)
    for (x, y), (a, b) in zip(cards, expected):
        assert abs(x-a) <= 21 and abs(y-b) <= 13


def test_ignore_unrelated_dialog(monkeypatch):
    game = Replay([{realm.战斗返回: (54, 48)}, {realm.确定: (1131, 660)}])
    monkeypatch.setattr(game.context, "key", lambda key: None, raising=False)
    with pytest.raises(ScreenTimeout):
        realm._投降(game)
    assert not game.taps


@pytest.mark.parametrize("label,empty", [(True, True), (True, False), (False, False), (False, True)])
def test_retry_checkbox(label, empty):
    dialog = {realm.重试提示: (959, 421), realm.确定: (1131, 660)}
    if label:
        dialog[realm.今日提示] = (994, 544)
    if empty:
        dialog[realm.空圆框] = (833, 542)
    game = Replay([{realm.再次挑战: (1295, 773)}, dialog, dialog, dialog, {realm.战斗返回: (54, 48)}])
    realm._开战(game, 7, True)
    assert sum(abs(x - 833) <= 5 and abs(y - 542) <= 5 for x, y in game.taps) == int(label and empty)
    assert len(game.taps) == 2 + int(label and empty)


def test_zero_at_start():
    page = {**grid(range(6, 9)), realm.无票: (1760, 51), realm.进攻: (580, 987)}
    game = Replay([page])
    assert realm.run(game) == 0
    assert not game.taps
    assert game.elapsed < 1


def test_zero_before_attack():
    game = Replay([grid(range(3))] * 2 + [{realm.无票: (1760, 51), realm.进攻: (580, 987)}])
    assert realm.run(game) == 0
    assert len(game.taps) == 1


def test_last_ticket_mid_page():
    page = {**grid((1, 2)), realm.无票: (1760, 51)}
    game = Replay([grid(range(3))] * 2 + [{realm.进攻: (580, 987)}, {realm.继续: (960, 1030)}, page, page])
    assert realm.run(game, 30) == 0
    assert "没有票" in game.device.logs[-1]["message"]
    assert len(game.taps) == 2


@pytest.mark.parametrize("limit", [0, 1, 2])
def test_exhaust_then_win_elsewhere(limit):
    both = grid([6, 8])
    frames = [both, both]
    for _ in range(limit + 1):
        frames.extend([{realm.进攻: (900, 800)}, {realm.失败: (1250, 290)}, both, both])
    frames.extend([{realm.进攻: (900, 800)}, {realm.继续: (960, 1030)}, grid([6]), grid([6])])
    game = Replay(frames)
    assert realm.run(game, 30, limit) == 0
    assert len(game.taps) == 2 * (limit + 2)
    assert all(abs(x - 459) <= 21 for x, y in game.taps[:-2:2])
    assert abs(game.taps[-2][0] - 1455) <= 21
    notices = [entry for entry in game.device.logs if entry.get("notify") == "realm_exhausted"]
    assert len(notices) == 1 and "第7格" in notices[0]["message"]


def test_retreats_are_not_repeated_on_last_opponent(monkeypatch):
    game = Replay([])
    panels = iter([((7,), False)] * 3 + [(tuple(range(9)), False)])
    monkeypatch.setattr(realm, "_读面板", lambda game: next(panels))
    fights, retreats = [], []
    monkeypatch.setattr(realm, "_开战", lambda game, i, quick: fights.append((i, quick)) is None)
    monkeypatch.setattr(realm, "_投降", lambda game: retreats.append(1))
    monkeypatch.setattr(game, "wait", lambda *args, **kwargs: None)
    assert realm.run(game) == 1
    assert len(retreats) == 4
    assert fights == [(7, False)] + [(7, True)] * 4 + [(7, False)] * 2
    assert not any(entry.get("notify") for entry in game.device.logs)


@pytest.mark.parametrize("limit", [-1, 3])
def test_retry_bounds(limit):
    with pytest.raises(ValueError):
        realm.run(Replay([]), 1, limit)


def test_disable_retreats_still_retries_last_opponent():
    last = grid([7])
    frames = [last, last, {realm.进攻: (900, 800)}, {realm.失败: (1250, 290)}, last, last]
    frames.extend([{realm.进攻: (900, 800)}, {realm.继续: (950, 980)}, grid(range(9)), grid(range(9))])
    game = Replay(frames)
    assert realm.run(game, 是否打9退4=False) == 1
    assert len(game.taps) == 4
    assert not any("投降" in step["name"] for step in game.steps)


@pytest.mark.parametrize("name,empty", [("ten", False), ("zero-grid", True), ("zero-popup", True)])
def test_ticket_counter_includes_tens_place(name, empty):
    from pathlib import Path
    import cv2
    import numpy as np
    from src.oooonmyoji.devices.protocol import DeviceFrame

    path = Path(__file__).parent / "fixtures" / "realm" / f"{name}.png"
    pixels = np.zeros((1080, 1920, 3), np.uint8)
    pixels[25:73, 1705:1789] = cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
    game = Replay([DeviceFrame(1920, 1080, pixels)])
    assert game.visible(realm.无票) is empty
