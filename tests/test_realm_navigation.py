import pytest

from autoflow import Frame, Replay, ScreenTimeout
from autoflow.vision.ocr import OcrResult
from scripts import _navigation as nav
from scripts import 寮突破 as guild
from scripts import 结界突破 as realm
from scripts import 御魂 as souls
from scripts.英杰试炼.源赖光 import 鬼兵演武 as drill


home = {nav.庭院组队: (685, 990), nav.探索入口: (796, 195)}
world = {nav.突破入口: (422, 1001)}
personal = {nav.结界突破标题: (950, 140), nav.个人选中: (1844, 455), nav.寮入口: (1844, 641)}
clan = {nav.结界突破标题: (950, 140), nav.寮页: (1844, 641), nav.个人入口: (1844, 455)}


@pytest.mark.parametrize("page,target", [(personal, "个人突破"), (clan, "寮突破")])
def test_already_there(page, target):
    game = Replay([page])
    assert nav.前往(game, target).identify(nav.画面) == target
    assert not game.taps


def test_guild_from_home(monkeypatch):
    final = {**clan, guild.次数栏: (321, 863)}
    game = Replay([home] * 5 + [{}] + [world] * 4 + [personal] * 3 + [final] * 4)
    monkeypatch.setattr(Frame, "bgr", lambda self, *, reference=True: None)
    monkeypatch.setattr(guild, "stats", lambda *args: (0, 90))
    monkeypatch.setattr(guild, "cards", lambda pixels: [])
    assert guild._读取(game)[:2] == (0, 90)
    assert len(game.taps) == 3
    for tap, expected in zip(game.taps, [(796, 195), (422, 1001), (1844, 641)]):
        assert tap == pytest.approx(expected, abs=3)


def test_personal_from_guild():
    game = Replay([clan] * 4 + [personal] * 4)
    assert realm._读面板(game) == (tuple(range(9)), False)
    assert len(game.taps) == 1
    assert game.taps[0] == pytest.approx((1844, 455), abs=3)


@pytest.mark.parametrize("frame", [{}, {**clan, **personal}, {nav.结界突破标题: (950, 140)}])
def test_unknown_or_ambiguous_never_taps(frame):
    game = Replay([frame])
    with pytest.raises(ScreenTimeout):
        nav.前往(game, "个人突破")
    assert not game.taps


def test_stuck_screen_does_not_repeat_click():
    game = Replay([home])
    with pytest.raises(ScreenTimeout):
        nav.前往(game, "个人突破")
    assert len(game.taps) == 1


def test_loading_before_settlement():
    game = Replay([{}, {realm.继续: (950, 980)}, {}, personal, personal])
    assert realm._读面板(game) == (tuple(range(9)), False)
    assert len(game.taps) == 1


def test_awakening_returns_one_level_then_enters_realm():
    buttons = {nav.返回上一级: (60, 56), nav.直回庭院: (173, 56)}
    tower = {**buttons, nav.觉醒之塔标题: (326, 55)}
    game = Replay([tower] * 4 + [{**buttons, **world}] * 3 + [personal] * 4)
    realm._读面板(game)
    assert len(game.taps) == 2
    assert game.taps[0] == pytest.approx((60, 56), abs=3)
    assert game.taps[1] == pytest.approx((422, 1001), abs=3)


def test_arrow_alone_is_not_a_route():
    game = Replay([{nav.返回上一级: (60, 56)}])
    nav.尝试导航(game, game.frame(), "个人突破")
    assert not game.taps


def test_return_home_from_other_page():
    tower = {nav.直回庭院: (173, 56)}
    game = Replay([tower] * 2 + [{}] + [home] * 4 + [world] * 3 + [personal] * 4)
    assert realm._读面板(game) == (tuple(range(9)), False)
    assert len(game.taps) == 3
    assert game.taps[0] == pytest.approx((173, 56), abs=3)


def test_explore_prefers_direct_route_even_with_home_button():
    page = {**world, nav.直回庭院: (173, 56)}
    game = Replay([page] * 4 + [personal] * 4)
    realm._读面板(game)
    assert len(game.taps) == 1
    assert game.taps[0] == pytest.approx((422, 1001), abs=3)


def test_transient_home_button_is_not_clicked():
    game = Replay([{nav.直回庭院: (173, 56)}, {}, personal, personal])
    realm._读面板(game)
    assert not game.taps


def test_drill_via_hero_trials():
    explore = {**world, nav.英杰入口: (1287, 1005)}
    trial = {nav.英杰标题: (325, 56), nav.演武入口: (170, 611)}
    goal = {drill.标题: (320, 55), drill.挑战: (1780, 950)}
    game = Replay([home] * 3 + [explore] * 2 + [trial] * 2 + [goal] * 3)
    assert drill._回到挑战页(game).target == drill.挑战
    assert len(game.taps) == 3
    assert game.taps[-1] == pytest.approx((170, 611), abs=3)


snake = {nav.御魂标题: (280, 56), nav.大蛇标签: (68, 236), "souls_floor": (1510, 940)}


def _探索文字结果():
    return [OcrResult("探索", 0.99, ((1150, 340), (1210, 340), (1210, 400), (1150, 400)))]


def test_new_courtyard_uses_text_to_enter_orochi():
    explore = {**world, nav.御魂入口: (284, 999)}
    menu = {nav.御魂标题: (280, 56), nav.大蛇入口: (445, 348)}
    new_home = {}
    game = Replay(
        [new_home] * 2 + [explore] * 2 + [menu] * 2 + [snake] * 2,
        ocr=[_探索文字结果() for _ in range(4)],
    )
    assert nav.前往(game, "八岐大蛇").identify(nav.画面) == "八岐大蛇"
    assert len(game.taps) == 3
    assert game.taps[0] == pytest.approx((1180, 370), abs=3)
    assert game.taps[1] == pytest.approx((284, 999), abs=3)
    assert game.taps[2] == pytest.approx((445, 348), abs=3)


def test_souls_run_from_new_courtyard(monkeypatch):
    explore = {**world, nav.御魂入口: (284, 999)}
    menu = {nav.御魂标题: (280, 56), nav.大蛇入口: (445, 348)}
    floor = {**snake, "souls_floor": (1510, 940), "challenge": (1780, 950)}
    new_home = {}
    game = Replay(
        [new_home] * 3 + [explore] * 2 + [menu] * 2 + [floor] * 2,
        ocr=[_探索文字结果() for _ in range(4)],
    )
    monkeypatch.setattr(souls, "选择层", lambda *args: None)
    monkeypatch.setattr(souls, "队长", lambda *args, **kwargs: 1)
    assert souls.run(game, 1, 目标副本="1层") == 1
    assert len(game.taps) == 3
    assert game.taps[0] == pytest.approx((1180, 370), abs=3)


@pytest.mark.parametrize("count", [1, 3])
def test_souls_default_picks_sorrow_from_another_floor(monkeypatch, count):
    explore = {**world, nav.御魂入口: (284, 999)}
    menu = {nav.御魂标题: (280, 56), nav.大蛇入口: (445, 348)}
    other = {**snake, nav.悲鸣: (237, 829)}
    selected = {**snake, nav.悲鸣选中: (220, 830), nav.巫女大蛇: (1550, 207)}
    game = Replay([{}, home, home, home, explore, explore, menu, menu] + [other] * 4 + [selected] * 2, count=count)
    monkeypatch.setattr(souls, "队长", lambda *args, **kwargs: 1)
    assert souls.run(game, 1) == 1
    assert len(game.taps) == 4
    assert game.taps[-1] == pytest.approx((237, 829), abs=3)


def test_sorrow_waits_for_scroll_to_settle_before_tapping():
    moving = {**snake, nav.悲鸣: (235, 803)}
    stable = {**snake, nav.悲鸣: (235, 974)}
    selected = {**snake, nav.悲鸣选中: (235, 974), nav.巫女大蛇: (1550, 207)}
    game = Replay([moving, stable, stable, stable, selected, selected])
    nav.选择悲鸣(game)
    assert len(game.taps) == 1
    assert game.taps[0] == pytest.approx((235, 974), abs=3)


def test_missing_floor_never_starts_combat():
    game = Replay([{**snake, "challenge": (1780, 950)}])
    with pytest.raises(ScreenTimeout, match="未找到悲鸣"):
        souls.run(game, 1)
    assert len(game.swipes) == 3 and not game.taps


def test_member_returns_to_home_instead_of_entering_floor(monkeypatch):
    explore = {**world, nav.直回庭院: (173, 56), nav.御魂入口: (284, 999)}
    game = Replay([explore] * 3 + [home] * 2, index=1, count=2)
    monkeypatch.setattr(souls, "队员", lambda *args: 1)
    assert souls.run(game, 1) == 1
    assert len(game.taps) == 1
    assert game.taps[0] == pytest.approx((173, 56), abs=3)


def _ocr_layer(text: str):
    return [OcrResult(text, 0.98, ((180, 420), (260, 420), (260, 455), (180, 455)))]


@pytest.mark.parametrize("index", [0, 1])
def test_floor_test_stops_before_party_or_challenge(monkeypatch, index):
    game = Replay([snake], index=index, count=2, ocr=[_ocr_layer("壹层")])
    for name in ("队长", "队员", "登记"):
        monkeypatch.setattr(souls, name, lambda *a, **kw: pytest.fail("unexpected party action"))
    assert souls.run(game, 目标副本="1层", 自动选层=False, 仅测试选层=True) == 0
    assert len(game.taps) == 1
    assert game.taps[0] == pytest.approx((220, 438), abs=3)


def test_floor_test_does_not_touch_room():
    game = Replay([{"room": (100, 100), "challenge": (1780, 950)}])
    with pytest.raises(ScreenTimeout, match="组队或战斗"):
        souls.run(game, 仅测试选层=True)
    assert not game.taps


def test_team_button_with_wrong_floor_highlight_does_not_count(monkeypatch):
    import numpy as np
    game = Replay([snake])
    pixels = np.zeros((1080, 1920, 3), dtype=np.uint8)
    pixels[260:320, 145:330] = (20, 40, 160)
    frame = Frame(game.frame().find, pixels=lambda _: pixels,
                  recognize=lambda _: _ocr_layer("拾层"))
    monkeypatch.setattr(game, "frame", lambda: frame)
    with pytest.raises(ScreenTimeout, match="未确认拾层高亮"):
        nav.选择层(game, "10层")
    pixels[410:465, 145:330] = (20, 40, 160)
    nav.选择层(game, "10层")


def test_select_layer_uses_exact_chinese_label_after_scroll():
    floor = {"souls_floor": (1510, 940)}
    # The first view does not contain 叁层. After one downward drag, OCR sees the exact label.
    game = Replay([floor], ocr=[[], [], [], _ocr_layer("叁层")])
    nav.选择层(game, "3层")
    assert game.swipes == [(220, 300, 220, 850, 450)]
    assert game.taps[0] == pytest.approx((220, 438), abs=3)
    assert game.device.logs[-1]["message"] == "已识别并选择八岐大蛇·3层（叁层）"


def test_select_layer_clicks_visible_label_without_fixed_row_template():
    floor = {"souls_floor": (1510, 940)}
    game = Replay([floor], ocr=[_ocr_layer("拾层")])
    nav.选择层(game, "10层")
    assert not game.swipes
    assert game.taps[0] == pytest.approx((220, 438), abs=3)


@pytest.mark.parametrize("dungeon, label", [
    ("1层", "壹层"), ("2层", "贰层"), ("3层", "叁层"), ("4层", "肆层"), ("5层", "伍层"),
    ("6层", "陆层"), ("7层", "柒层"), ("8层", "捌层"), ("9层", "玖层"), ("10层", "拾层"),
])
def test_every_layer_maps_to_its_exact_chinese_label(dungeon, label):
    floor = {"souls_floor": (1510, 940)}
    game = Replay([floor], ocr=[_ocr_layer(label)])
    nav.选择层(game, dungeon)
    assert not game.swipes
    assert game.device.logs[-1]["message"] == f"已识别并选择八岐大蛇·{dungeon}（{label}）"


@pytest.mark.parametrize("dungeon", ["悲鸣", "神罚", "虚无"])
def test_select_special_dungeon_by_exact_label(dungeon):
    floor = {"souls_floor": (1510, 940)}
    page = {nav.御魂标题: (280, 56), nav.大蛇标签: (68, 236), **floor}
    game = Replay([page], ocr=[_ocr_layer(dungeon)])
    nav.选择特殊副本(game, dungeon)
    assert not game.swipes
    assert game.taps[0] == pytest.approx((220, 438), abs=3)
    assert game.device.logs[-1]["message"] == f"已识别并选择八岐大蛇·{dungeon}"


def test_void_story_page_is_reported_without_waiting_for_team_button():
    page = {nav.御魂标题: (280, 56), nav.大蛇标签: (68, 236)}
    game = Replay([page], ocr=[_ocr_layer("虚无"), _ocr_layer("开启"), _ocr_layer("剧情")])
    assert nav.选择特殊副本(game, "虚无") is True
    assert game.device.logs[-1]["message"] == "已跳转八岐大蛇·虚无，但当前为序章剧情入口"


@pytest.mark.parametrize("dungeon", ["神罚", "虚无"])
def test_souls_run_dispatches_special_dungeon(dungeon, monkeypatch):
    called = []
    game = Replay([snake])
    monkeypatch.setattr(souls, "尝试导航", lambda *args: None)
    monkeypatch.setattr(souls, "选择特殊副本", lambda game, value: called.append(value))
    monkeypatch.setattr(souls, "队长", lambda *args, **kwargs: 1)
    assert souls.run(game, 1, 目标副本=dungeon) == 1
    assert called == [dungeon]
    assert game.device.logs[0]["message"] == f"目标御魂副本参数：{dungeon}"


def test_souls_run_stops_with_clear_message_on_void_story(monkeypatch):
    game = Replay([snake])
    monkeypatch.setattr(souls, "尝试导航", lambda *args: None)
    monkeypatch.setattr(souls, "选择特殊副本", lambda game, value: True)
    with pytest.raises(ScreenTimeout, match="虚无序章"):
        souls.run(game, 1, 目标副本="虚无")
