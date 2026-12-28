from pathlib import Path

import cv2
import numpy as np
import pytest

from scripts import _guild, 寮突破 as guild
from src.oooonmyoji.sdk.testing import Replay


def card(seed, x):
    return x, 300, np.random.default_rng(seed).integers(0, 255, (52, 301), dtype=np.uint8)


def simulate(monkeypatch, pages, results, retries=2):
    game = Replay([])
    calls = []
    pages = iter(p if len(p) == 5 else (*p, False) for p in pages)
    results = iter(results)
    monkeypatch.setattr(guild, "_读取", lambda game: next(pages))

    def fight(game, x, y):
        calls.append(x)
        return next(results)

    monkeypatch.setattr(guild, "_挑战", fight)
    return guild.run(game, retries), calls, game


def test_retry_moved_player_then_skip(monkeypatch):
    a, b = card(1, 860), card(2, 1370)
    moved = [card(2, 860), card(1, 1370)]
    pages = [(6, 5, 240, [a, b])] + [(6, 5, 240, moved)] * 3 + [(5, 6, 920, [a])]
    wins, calls, game = simulate(monkeypatch, pages, [False, False, False, True])
    assert (wins, calls) == (1, [860, 1370, 1370, 860])
    assert [step["name"] for step in game.steps] == [
        "寮突破 对手 1 · 首次挑战",
        "寮突破 对手 1 · 重试 1/2",
        "寮突破 对手 1 · 重试 2/2",
        "寮突破 对手 2 · 首次挑战",
    ]
    assert "重试次数已用尽" in game.device.logs[-1]["message"]


def test_regeneration_and_zero(monkeypatch):
    a, b = card(1, 860), card(2, 1370)
    pages = [(1, 10, 240, [a]), (1, 11, 240, [b]), (0, 12, 240, [a])]
    wins, calls, game = simulate(monkeypatch, pages, [True, True])
    assert (wins, calls) == (2, [860, 1370])
    assert "没有挑战次数" in game.device.logs[-1]["message"]


def test_no_retries_and_scroll(monkeypatch):
    a = card(1, 860)
    pages = [(6, 10, 240, [a]), (6, 10, 240, [a]), (6, 10, 920, [card(1, 1370)])]
    wins, calls, game = simulate(monkeypatch, pages, [False], 0)
    assert calls == [860] and not wins and len(game.swipes) == 1


@pytest.mark.parametrize("count,progress", [(0, 55), (6, 100)])
def test_stops_before_attack(monkeypatch, count, progress):
    assert simulate(monkeypatch, [(count, progress, 500, [card(1, 860)])], [])[:2] == (0, [])


@pytest.mark.parametrize("count", range(7))
def test_digits(count):
    a = np.full((1080, 1920, 3), 36, np.uint8)
    a[842:884, 409:477] = 165
    for x, digit in ((417, str(count)), (453, "6")):
        cv2.putText(a, digit, (x, 875), cv2.FONT_HERSHEY_SIMPLEX, 1, (30, 30, 30), 2)
    cv2.line(a, (439, 874), (449, 852), (35, 35, 35), 1)
    a[570:605, 406:439] = _guild._template("guild-percent")
    cv2.putText(a, "2.22", (334, 597), cv2.FONT_HERSHEY_SIMPLEX, 1, (250, 250, 250), 2)
    a[570:604, 290:293] = 240
    assert _guild.stats(a) == (count, 2.22)
    a[558:619, 290:485] = 0
    assert _guild.stats(a) == (count, None)
    a[842:884, 409:477] = 0
    with pytest.raises(ValueError):
        _guild.stats(a)


@pytest.mark.parametrize("lost", [True, False])
def test_settlement(lost):
    result = {guild.失败 if lost else guild.继续: (960, 1030)}
    game = Replay([{guild.进攻: (990, 570)}, {}, result, result, {guild.寮页: (1, 1), guild.次数栏: (2, 2)}])
    assert guild._挑战(game, 865, 295) is (not lost)
    assert len(game.taps) == 3


def test_retry_after_reappearing(monkeypatch):
    a, b = card(1, 860), card(2, 1370)
    pages = [(6, 5, 240, [a]), (6, 5, 240, [b]), (5, 6, 240, [a]), (4, 7, 920, [])]
    wins, calls, game = simulate(monkeypatch, pages, [False, True, True])
    assert (wins, calls) == (2, [860, 1370, 860])
    assert game.steps[-1]["name"] == "寮突破 对手 1 · 重试 1/2"


@pytest.mark.parametrize("value", [2000, 4111, 9111])
def test_progress_glare(value):
    path = Path(__file__).parent / "fixtures" / "guild" / f"progress-{value}.png"
    a = np.zeros((620, 485, 3), np.uint8)
    a[558:619, 290:485] = cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
    assert _guild._progress(a) == value / 100


def test_unknown_progress_does_not_block_or_ignore_zero(monkeypatch):
    pages = [(1, None, 240, [card(1, 860)]), (0, None, 240, [card(2, 1370)])]
    wins, calls, game = simulate(monkeypatch, pages, [True])
    assert (wins, calls) == (1, [860])
    assert "没有挑战次数" in game.device.logs[-1]["message"]


def test_dimmed_counter():
    path = Path(__file__).parent / "fixtures" / "guild" / "count-dim.png"
    a = np.zeros((1080, 1920, 3), np.uint8)
    a[842:884, 409:477] = cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
    assert _guild.stats(a)[0] == 6


def test_guild_cleared_before_full_progress(monkeypatch):
    pages = [(6, 91.11, 240, [card(1, 860)], True), (5, 100, 240, [card(2, 1370)], True)]
    wins, calls, game = simulate(monkeypatch, pages, [True])
    assert (wins, calls) == (1, [860])
    assert "100%" in game.device.logs[-1]["message"]


def test_cleared_scroll_before_stopping(monkeypatch):
    pages = [(6, 91.11, 240, [], True), (6, 91.11, 920, [], True)]
    wins, calls, game = simulate(monkeypatch, pages, [])
    assert not calls and len(game.swipes) == 1
    assert "已攻破" in game.device.logs[-1]["message"]


@pytest.mark.parametrize(
    "page,reason",
    [
        ((6, 91.11, None, [], True), "已攻破"),
        ((6, 100, 240, []), "已攻破"),
        ((0, None, 240, []), "没有挑战次数"),
    ],
)
def test_finish_notification(monkeypatch, page, reason):
    _, _, game = simulate(monkeypatch, [page], [])
    notices = [entry for entry in game.device.logs if entry.get("notify") == "guild_finished"]
    assert len(notices) == 1
    assert reason in notices[0]["message"]


def test_notify_only_after_last_opponent_exhausted(monkeypatch):
    page = (6, 20, None, [card(1, 860), card(2, 1370)])
    _, calls, game = simulate(monkeypatch, [page] * 7, [False] * 6)
    assert calls == [860] * 3 + [1370] * 3
    notices = [entry for entry in game.device.logs if entry.get("notify")]
    assert notices == [game.device.logs[-1]]
    assert "只剩未能击败的对手" in notices[0]["message"]
