"""从庭院或探索自动进入英杰试炼的鬼兵演武，请预先选用源赖光并开启自动战斗。目标等级为 0 时只按次数挑战，设为 1～40 时达标即停。勾选使用经验加成后，首次挑战前主动检查并开启可用的限时经验加成。"""

import re

import cv2
import numpy as np

from autoflow import Game, Image, Match, ScreenTimeout, multi_instance

from scripts._navigation import 尝试导航, 演武标题 as 标题

挑战 = Image("assets/templates/oni-drill/oni-drill-challenge.png", (1580, 805, 340, 275), 0.82)
战斗 = Image("assets/templates/oni-drill/battle.png", (30, 100, 520, 125), 0.74)
提醒 = Image("assets/templates/oni-drill/exp-warning.png", (570, 340, 780, 200), 0.85)
加成 = Image("assets/templates/oni-drill/bonus.png", (1160, 10, 160, 160), 0.78)
奖励 = Image("assets/templates/task_3-templates.png", (678, 566, 555, 437))
继续 = Image(
    "assets/templates/task_6-templates.png",
    (679, 917, 555, 163),
    0.79,
    ("assets/templates/wait_for_empty_party_slot_1-templates.png", "assets/templates/realm/realm-reward-continue.png"),
)
失败 = Image(
    "assets/templates/realm/retreat-loss.png",
    (930, 100, 660, 400),
    0.75,
    ("assets/templates/realm/loss-alt.png",),
)
# 1920×1080 参考坐标，只截左下角的 Lv. 行，避开下方经验值。
等级区域 = (158, 735, 158, 43)
点击偏移 = 30
点击间隔 = (0.2, 0.5)


def _读取等级(game: Game) -> int:
    for _ in range(4):
        for _ in range(25):
            frame = game.frame()
            if frame.find(挑战):
                break
            game.sleep(0.2)
        else:
            raise ScreenTimeout(f"等待画面超时 {(挑战,)}")
        items = frame.ocr(等级区域)
        if items and all(item.confidence >= 0.8 for item in items):
            text = "".join(item.text for item in sorted(items, key=lambda item: min(x for x, _ in item.box)))
            match = re.fullmatch(r"(?:lv[.。:：]?)?([1-9]\d?)", "".join(text.split()), re.I)
            if match and int(match[1]) <= 40:
                return int(match[1])
        game.sleep(0.4)
    raise ScreenTimeout("无法确认鬼兵部等级，已停止挑战，请检查挑战页和 OCR")


def _点击(game: Game, x: int, y: int) -> None:
    game.tap(x, y, random_offset=点击偏移, random_interval=点击间隔)


def _经验开关(image: np.ndarray) -> list[int]:
    # 面板随可用加成数量变化，按行查找蓝色经验瓶和同一高度的红色关闭开关。
    image = cv2.resize(image, (1920, 1080)) if image.shape[:2] != (1080, 1920) else image
    panel = image[170:800, 550:1370]
    # 只剩永久加成时面板会缩短，用中间区域确认背景。
    if np.mean(panel[240:390, :, 2] > 175) < 0.5:
        raise ScreenTimeout("未确认加成面板，停止以免误点")
    icons = panel[:, 12:90]
    blue = cv2.inRange(icons, np.array((175, 115, 50), dtype=np.uint8), np.array((255, 226, 190), dtype=np.uint8))
    blue[cv2.subtract(icons[:, :, 0], icons[:, :, 2]) < 35] = 0
    red = cv2.inRange(panel[:, 610:725], np.array((0, 0, 120), dtype=np.uint8), np.array((95, 85, 255), dtype=np.uint8))
    rows = np.flatnonzero(np.count_nonzero(red, axis=1) > 45)
    switches: list[int] = []
    for group in np.split(rows, np.flatnonzero(np.diff(rows) > 5) + 1):
        if len(group) < 15:
            continue
        y = int((group[0] + group[-1]) // 2)
        if cv2.countNonZero(blue[max(0, y - 32) : y + 32]) > 450:
            switches.append(y + 170)
    return switches


def _面板(game: Game) -> list[int]:
    game.sleep(0.8)
    return _经验开关(game.frame().bgr())


def _处理提醒(game: Game, warning: Match, *, 取消: bool) -> None:
    for _ in range(3):
        _点击(game, warning.x + (-55 if 取消 else 285), warning.y + 238)
        game.sleep(0.8)
        next_warning = game.frame().find(提醒)
        if not next_warning:
            return
        warning = next_warning
    raise ScreenTimeout("经验提醒连续 3 次未关闭")


def _开启加成(game: Game) -> bool:
    for attempt in range(3):
        game.click(加成, timeout=5, page=True, random_offset=点击偏移, random_interval=点击间隔)
        try:
            rows = _面板(game)
            break
        except ScreenTimeout:
            # 只有确认仍在明亮挑战页时才重按入口，避免把已打开的面板关掉。
            hit = _观察(game, 导航=False)
            if attempt == 2 or not hit or hit.target != 挑战:
                raise
            game.log("加成面板未打开，重新点击入口")
    if not rows:
        game.log("未发现需要开启的限时经验加成，本次运行不再检查")
        return False
    for _ in range(2):
        if not rows:
            break
        y = rows[0]
        # 开关较窄，偏移可能落在边缘。只有重新确认仍为红色才重试。
        for _ in range(3):
            _点击(game, 1240, y)
            rows = _面板(game)
            if not any(abs(new_y - y) < 35 for new_y in rows):
                break
        else:
            game.log("经验加成连续 3 次未开启，本次运行跳过加成检查")
            return False
        game.log("已开启一项经验加成")
    return True


def _观察(game: Game, *, 导航: bool = True) -> Match | None:
    frame = game.frame()
    if frame.find(标题):
        if warning := frame.find(提醒):
            return warning
        button = frame.find(挑战)
        if not button:
            return None
        # 相关性匹配也能命中变暗的底图。先排除遮罩，只把已确认的面板当作可关闭项。
        if frame.has_pixels():
            image = frame.bgr(reference=False)
            h, w = image.shape[:2]
            region = image[round(h * 0.82) : round(h * 0.87), round(w * 0.89) : round(w * 0.95), 2]
            if np.mean(region > 160) < 0.15:
                # 加成面板的左侧有蓝色经验瓶或金币；仅有浅色背景不足以确认弹窗类型。
                icons = image[round(h * 0.16) : round(h * 0.74), round(w * 0.295) : round(w * 0.33)]
                blue = cv2.inRange(icons, np.array((175, 115, 50), dtype=np.uint8), np.array((255, 226, 180), dtype=np.uint8))
                gold = cv2.inRange(icons, np.array((0, 140, 205), dtype=np.uint8), np.array((85, 245, 255), dtype=np.uint8))
                if np.mean(cv2.bitwise_or(blue, gold) > 0) < 0.012:
                    return None
                try:
                    _经验开关(image)
                except ScreenTimeout:
                    return None
                return frame.find(加成)
        return button
    hit = frame.first(战斗, 继续, 奖励, 失败)
    if not hit and 导航:
        尝试导航(game, frame, "鬼兵演武")
    return hit


def _回到挑战页(game: Game, hit: Match | None = None) -> Match:
    # 只清理已识别的界面；未知画面等候恢复，不点返回键或任意坐标。
    clicks: dict[str | Image, int] = {}
    for attempt in range(45):
        hit = hit or _观察(game)
        if hit and hit.target in (挑战, 提醒, 战斗):
            return hit
        if attempt in (10, 30):
            game.log("等待返回鬼兵演武挑战页，正在重新识别画面")
        if hit and clicks.get(hit.target, 0) < 5:
            clicks[hit.target] = clicks.get(hit.target, 0) + 1
            if hit.target == 加成:
                _点击(game, 1510, 575)
            elif hit.target == 失败:
                _点击(game, 960, 1030)
            else:
                _点击(game, hit.x, hit.y)
        game.sleep(0.7)
        hit = None
    raise ScreenTimeout("未能返回鬼兵演武挑战页，请检查当前画面")


def _检查加成(game: Game) -> tuple[Match, bool]:
    game.log("正在检查限时经验加成")
    try:
        enabled = _开启加成(game)
    except ScreenTimeout as exc:
        game.log(f"加成检查失败，本次运行跳过：{exc}")
        enabled = False
    else:
        _点击(game, 1510, 575)
        game.sleep(0.7)
    return _回到挑战页(game), enabled


def _等待结果(game: Game, 已开战: bool) -> Match | None:
    # 只有点击后一直停在明亮的挑战页才判为漏点。已见战斗时，直接回页也算完成。
    连续停留 = 0
    for i in range(600):
        hit = _观察(game, 导航=False)
        if hit and hit.target == 战斗:
            已开战 = True
        elif hit and hit.target == 挑战:
            if 已开战:
                return None
            连续停留 += 1
            if 连续停留 >= 6:
                if i > 10:
                    raise ScreenTimeout("已回到挑战页但无法确认上次战斗结果，停止以免重复挑战")
                return hit
        elif hit:
            return hit
        else:
            连续停留 = 0
        game.sleep(0.5)
    raise ScreenTimeout("长时间未识别到结算或挑战页，已停止")


def _完成一轮(game: Game, button: Match, 使用加成: bool, 已检查: bool) -> bool:
    for attempt in range(3):
        if button.target == 提醒 and 使用加成 and not 已检查:
            _处理提醒(game, button, 取消=True)
            button, 使用加成 = _检查加成(game)
            已检查 = True
        if button.target == 提醒:
            _处理提醒(game, button, 取消=False)
        elif button.target == 挑战:
            _点击(game, button.x, button.y)
        hit = _等待结果(game, button.target == 战斗)
        if hit is None:
            return 使用加成
        if hit.target in (继续, 奖励, 失败):
            with game.step("领取奖励并返回挑战页", timeout=60):
                _回到挑战页(game, hit)
            return 使用加成
        if hit.target != 提醒 and attempt < 2:
            game.log(f"未进入战斗，尝试恢复挑战页（{attempt + 1}/2）")
        button = _回到挑战页(game, hit)
    raise ScreenTimeout("多次尝试仍无法开始挑战，请检查体力或当前画面")


@multi_instance(independent=True)
def run(game: Game, 挑战次数: int = 20, 目标鬼兵部等级: int = 0, 使用经验加成: bool = True) -> int:
    if 挑战次数 < 1:
        raise ValueError("挑战次数至少为 1")
    if not 0 <= 目标鬼兵部等级 <= 40:
        raise ValueError("目标鬼兵部等级必须在 0～40 之间，0 表示只按次数挑战")

    只按次数 = 目标鬼兵部等级 == 0
    首次检查待执行 = 使用经验加成
    for 已完成 in range(挑战次数):
        with game.step(f"第 {已完成 + 1}/{挑战次数} 次挑战", timeout=450):
            button = _回到挑战页(game)
            有提醒 = button.target == 提醒
            if 有提醒 and (使用经验加成 or not 只按次数):
                _处理提醒(game, button, 取消=True)
                button = _回到挑战页(game)
            if not 只按次数 and button.target != 战斗:
                等级 = _读取等级(game)
                game.log(f"鬼兵部 Lv.{等级}，目标 Lv.{目标鬼兵部等级}")
                if 等级 >= 目标鬼兵部等级:
                    game.log(f"已达到目标等级，完成 {已完成} 次挑战")
                    return 已完成
            已检查 = False
            if 使用经验加成 and button.target == 挑战 and (首次检查待执行 or 有提醒):
                with game.step("检查经验加成", timeout=60):
                    button, 使用经验加成 = _检查加成(game)
                首次检查待执行 = False
                已检查 = True
            使用经验加成 = _完成一轮(game, button, 使用经验加成, 已检查)
            game.sleep(0.5)
    return 挑战次数
