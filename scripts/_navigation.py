"""突破、御魂和鬼兵演武共用的页面识别和导航路线。"""

from autoflow import Frame, Game, Image, ScreenTimeout
from autoflow.exceptions import OcrError

结界突破标题 = Image("assets/templates/realm/realm-title.png", (820, 90, 260, 110), 0.85)
个人选中 = Image("assets/templates/realm/realm-personal-active.png", (1770, 350, 145, 210), 0.85)
寮页 = Image("assets/templates/realm/guild-tab.png", (1750, 510, 165, 245), 0.83)
庭院组队 = Image("assets/templates/souls/party/souls_home.png", (601, 911, 173, 151), 0.82)
直回庭院 = Image("assets/templates/realm/nav-return-home.png", (118, 0, 118, 115), 0.90)
返回上一级 = Image("assets/templates/realm/nav-back.png", (0, 0, 118, 118), 0.90)
觉醒之塔标题 = Image("assets/templates/realm/nav-awakening-title.png", (208, 10, 250, 95), 0.80)
探索入口 = Image(
    "assets/templates/realm/nav-explore.png",
    (490, 100, 750, 240),
    0.76,
    ("assets/templates/navigation/explore-swing.png",),
)
突破入口 = Image("assets/templates/realm/nav-realm-entry.png", (0, 900, 1740, 180), 0.82)
个人入口 = Image("assets/templates/realm/nav-personal-tab.png", (1770, 350, 145, 210), 0.83)
寮入口 = Image("assets/templates/realm/nav-guild-entry.png", (1770, 535, 145, 210), 0.83)

关闭突破 = Image("assets/templates/navigation/close.png", (1710, 108, 200, 190), 0.83)
御魂入口 = Image("assets/templates/navigation/souls.png", (0, 900, 1740, 180), 0.81)
御魂标题 = Image("assets/templates/navigation/souls-title.png", (185, 0, 200, 110), 0.84)
大蛇入口 = Image("assets/templates/navigation/snake.png", (250, 90, 370, 530), 0.79)
大蛇标签 = Image("assets/templates/navigation/snake-tab.png", (0, 110, 130, 260), 0.85)
悲鸣 = Image("assets/templates/navigation/sorrow.png", (146, 118, 195, 936), 0.82)
悲鸣选中 = Image("assets/templates/navigation/sorrow-active.png", (115, 118, 253, 936), 0.91)
巫女大蛇 = Image("assets/templates/navigation/sorrow-boss.png", (1320, 109, 460, 204), 0.83)
英杰入口 = Image("assets/templates/navigation/hero.png", (0, 900, 1740, 180), 0.81)
英杰标题 = Image("assets/templates/navigation/trial-title.png", (174, 0, 316, 113), 0.85)
演武入口 = Image("assets/templates/navigation/drill.png", (50, 340, 290, 515), 0.80)
演武标题 = Image("assets/templates/oni-drill/title.png", (170, 0, 320, 125), 0.78)

画面: dict[str, tuple[str | Image, ...]] = {
    "觉醒之塔": (觉醒之塔标题, 返回上一级),
    "庭院": (庭院组队, 探索入口),
    "探索": (突破入口,),
    "个人突破": (结界突破标题, 个人选中),
    "寮突破": (结界突破标题, 寮页),
    "御魂": (御魂标题, 大蛇入口),
    "八岐大蛇": (御魂标题, 大蛇标签),
    "英杰试炼": (英杰标题,),
    "鬼兵演武": (演武标题,),
}

# 新版精简庭院去掉了底部功能栏，探索灯笼也变为会摆动、位置随实例变化的红灯笼。
# 旧模板无法稳定覆盖这种界面，因此用顶部探索区域的完整文字作为补充特征。
探索文字区 = (400, 120, 1050, 360)


def _唯一文字(frame: Frame, text: str, roi: tuple[int, int, int, int]) -> tuple[int, int] | None:
    """返回 ROI 内唯一完整匹配且置信度足够的文字中心（参考坐标）。"""
    try:
        results = frame.ocr(roi)
    except OcrError:
        return None
    matches = [item for item in results if item.text.strip() == text and item.confidence >= 0.8]
    if len(matches) != 1:
        return None
    box = matches[0].box
    xs = [point[0] for point in box]
    ys = [point[1] for point in box]
    return round((min(xs) + max(xs)) / 2), round((min(ys) + max(ys)) / 2)


def 识别画面(frame: Frame) -> str | None:
    """识别当前页面；旧模板优先，模板不确定时用文字补充识别新版庭院。"""
    当前 = frame.identify(画面)
    if 当前 is not None:
        return 当前
    if _唯一文字(frame, "探索", 探索文字区) is not None:
        return "庭院"
    return None


def _入口坐标(frame: Frame, 当前: str, 按钮: dict[str, str | Image]) -> tuple[int, int] | None:
    if 当前 == "庭院":
        # 先走旧版模板；新版庭院直接点文字识别到的探索灯笼。
        if hit := frame.find(探索入口):
            return hit.x, hit.y
        return _唯一文字(frame, "探索", 探索文字区)
    if hit := frame.find(按钮[当前]):
        return hit.x, hit.y
    return None


def 前往(game: Game, 目标: str) -> Frame:
    按钮: dict[str, str | Image] = {
        "觉醒之塔": 返回上一级,
        "庭院": 探索入口,
        "探索": 突破入口,
        "个人突破": 关闭突破,
        "寮突破": 关闭突破,
        "御魂": 返回上一级,
        "八岐大蛇": 返回上一级,
        "英杰试炼": 返回上一级,
        "鬼兵演武": 直回庭院,
    }
    if 目标 == "个人突破":
        按钮["寮突破"] = 个人入口
    elif 目标 == "寮突破":
        按钮["个人突破"] = 寮入口
    elif 目标 == "八岐大蛇":
        按钮.update(探索=御魂入口, 御魂=大蛇入口)
    elif 目标 == "鬼兵演武":
        按钮.update(探索=英杰入口, 英杰试炼=演武入口)
    elif 目标 == "庭院":
        按钮.update(探索=直回庭院, 八岐大蛇=直回庭院, 觉醒之塔=直回庭院, 御魂=直回庭院, 英杰试炼=直回庭院)
    else:
        raise ValueError(f"未配置前往{目标}的路线")
    previous = None
    visited: set[str] = set()
    reason = "未识别到唯一画面"
    for _ in range(101):
        frame = game.frame()
        current = 识别画面(frame)
        if current is not None and current == previous:
            if current == 目标:
                game.log(f"已到达{目标}")
                return frame
            if current not in 按钮:
                raise ScreenTimeout(f"没有从{current}前往{目标}的路线")
            if current not in visited:
                point = _入口坐标(frame, current, 按钮)
                reason = f"{current}未找到入口"
                if point is not None:
                    game.log(f"当前画面为{current}，点击入口前往{目标}")
                    game.tap(point[0], point[1], random_offset=3)
                    visited.add(current)
                    reason = f"点击{current}入口后未确认到达"
        previous = current
        game.sleep(0.3)
    raise ScreenTimeout(f"前往{目标}超时，{reason}")


def 尝试导航(game: Game, frame: Frame, 目标: str) -> None:
    # 探索地图也有回庭院按钮，优先使用已有的直接路线。
    当前 = 识别画面(frame)
    if 当前 is None:
        if not frame.find(直回庭院) or any(frame.find(t) for t in (突破入口, 结界突破标题, 探索入口)):
            return
        game.sleep(0.5)
        确认 = game.frame()
        if 识别画面(确认) or any(确认.find(t) for t in (突破入口, 结界突破标题, 探索入口, 觉醒之塔标题)):
            return
        hit = 确认.find(直回庭院)
        if not hit:
            return
        game.log(f"识别到直回庭院按钮，返回庭院后前往{目标}")
        game.tap(hit.x, hit.y, random_offset=3)
        for _ in range(24):
            game.sleep(0.35)
            frame = game.frame()
            当前 = 识别画面(frame)
            if 当前 is not None:
                break
        else:
            return
    if 当前 != 目标:
        前往(game, 目标)


def 选择悲鸣(game: Game) -> None:
    """只在八岐大蛇选层界面操作，核对悲鸣高亮和巫女大蛇后才允许开战。"""
    滑动次数 = 0
    点击次数 = 0
    for _ in range(12):
        frame = game.frame()
        if not frame.find(御魂标题) or not frame.find(大蛇标签):
            raise ScreenTimeout("未确认八岐大蛇选层页")
        if frame.find(巫女大蛇) and frame.find(悲鸣选中):
            break
        if hit := frame.find(悲鸣):
            # 松手后列表仍会惯性滚动，旧坐标可能已经变成拾层。
            game.sleep(0.3)
            current = game.frame()
            if not (current.find(御魂标题) and current.find(大蛇标签)):
                raise ScreenTimeout("未确认八岐大蛇选层页")
            stable = current.find(悲鸣)
            if not stable or abs(stable.y - hit.y) > 8:
                continue
            if 点击次数 >= 3:
                break
            点击次数 += 1
            game.tap(stable.x, stable.y, random_offset=3)
            game.sleep(0.6)
            continue
        if 滑动次数 == 3:
            raise ScreenTimeout("未找到悲鸣，请检查是否已解锁")
        滑动次数 += 1
        game.swipe(215, 877, 215, 270, duration_ms=500)
        game.sleep(0.8)
    game.sleep(0.35)
    frame = game.frame()
    if not all(frame.find(t) for t in (大蛇标签, 巫女大蛇, 悲鸣选中, "souls_floor")):
        raise ScreenTimeout("未确认选中悲鸣，已停止挑战")
    game.log("已确认八岐大蛇·悲鸣")


层名 = tuple(c + "层" for c in "壹贰叁肆伍陆柒捌玖拾") + ("悲鸣", "神罚", "虚无")
层列表 = (120, 100, 280, 950)


def _点击层名(game: Game, label: str) -> None:
    """滑动停止后再点，只有同一帧的目标文字和红色高亮重合才算成功。"""
    index = 层名.index(label)
    previous_y = None
    last_view = None
    unchanged = 0
    attempts = 0
    for _ in range(20):
        frame = game.frame()
        if frame.has_pixels() and not (frame.find(御魂标题) and frame.find(大蛇标签)):
            raise ScreenTimeout("未确认八岐大蛇选层页")
        hit = _唯一文字(frame, label, 层列表) if frame.has_pixels() else game.text(label, 层列表, timeout=0.35)
        if hit and 140 <= hit[1] <= 1020:
            last_view = None
            unchanged = 0
            x, y = hit
            if not frame.has_pixels():
                # 纯映射回放没有颜色信息。
                game.tap(x, y, random_offset=2)
                return
            if previous_y is None or abs(previous_y - y) > 8:
                previous_y = y
                game.sleep(0.25)
                continue
            b, g, r = frame.bgr()[y - 16:y + 16, 150:320].astype("int16").transpose(2, 0, 1)
            if ((r > 90) & (r > g * 2) & (r > b * 2)).mean() > 0.42:
                return
            if attempts >= 3:
                break
            game.tap(x, y, random_offset=2)
            attempts += 1
            game.sleep(0.55)
        else:
            下拖 = index < 5
            if frame.has_pixels():
                visible = sorted(层名.index(t.text.strip()) for t in frame.ocr(层列表)
                                 if t.text.strip() in 层名 and t.confidence >= 0.8)
                if visible:
                    下拖 = index < (min(visible) + max(visible)) / 2
                    unchanged = unchanged + 1 if visible == last_view else 0
                    last_view = visible
                    if unchanged >= 3:
                        raise ScreenTimeout(f"列表停在{层名[visible[0]]}至{层名[visible[-1]]}，未找到{label}，请检查是否已解锁")
            game.swipe(220, 300 if 下拖 else 850, 220, 850 if 下拖 else 300, duration_ms=450)
            game.sleep(0.85)
        previous_y = None
    raise ScreenTimeout(f"未确认{label}高亮，已停止")


def 选择层(game: Game, 目标副本: str) -> None:
    """在可拖动列表中识别并点击目标层名。

    选层列表会随着上次打开的位置变化，不能用固定的第几行或旧截图模板。
    这里始终按当前画面的完整中文层名查找，找不到时只拖动列表后再次识别。
    """
    if 目标副本 not in {f"{i}层" for i in range(1, 11)}:
        raise ScreenTimeout(f"未配置层级 {目标副本}")
    n = int(目标副本[:-1])
    label = 层名[n - 1]
    _点击层名(game, label)
    game.wait("souls_floor", timeout=8)
    game.log(f"已识别并选择八岐大蛇·{目标副本}（{label}）")


def 选择特殊副本(game: Game, 目标副本: str) -> bool:
    """按左侧可拖动列表中的完整文字选择神罚或虚无。

    返回值表示虚无当前是否停在“开启剧情”页面。该页面没有普通御魂的
    组队按钮，调用方需要提示先完成序章，不能继续点击普通挑战按钮。
    """
    if 目标副本 not in {"悲鸣", "神罚", "虚无"}:
        raise ScreenTimeout(f"未配置特殊副本 {目标副本}")
    frame = game.frame()
    if not frame.find(御魂标题) or not frame.find(大蛇标签):
        raise ScreenTimeout("未确认八岐大蛇选层页")
    _点击层名(game, 目标副本)
    if 目标副本 == "虚无":
        # 虚无未完成序章时会显示两行按钮文字“开启 / 剧情”，而不是组队按钮。
        # 先识别这个状态，给出可操作的原因，避免误报为普通页面超时。
        floor_hits = 0
        for _ in range(8):
            开启 = game.text("开启", (1450, 800, 470, 280), timeout=0.2)
            剧情 = game.text("剧情", (1450, 800, 470, 280), timeout=0.2)
            if 开启 and 剧情:
                game.log("已跳转八岐大蛇·虚无，但当前为序章剧情入口")
                return True
            if game.frame().find("souls_floor"):
                floor_hits += 1
                if floor_hits >= 2:
                    break
            else:
                floor_hits = 0
            game.sleep(0.4)
        else:
            game.wait("souls_floor", timeout=8)
    else:
        game.wait("souls_floor", timeout=8)
    game.log(f"已识别并选择八岐大蛇·{目标副本}")
    return False
