"""御魂和觉醒共用的房间、邀请和结算操作。"""

from autoflow import Game, ScreenTimeout

from scripts._navigation import 层名, 识别画面
from scripts._souls import 等待归队, 自动邀请 as 邀请本组


def 选择组队难度(game: Game, 目标副本: str) -> None:
    """在创建队伍弹窗的难度列里选中目标，避免沿用游戏记住的其它层数。"""
    if 目标副本 in {f"{i}层" for i in range(1, 11)}:
        label = 层名[int(目标副本[:-1]) - 1]
    elif 目标副本 in 层名[10:]:
        label = 目标副本
    else:
        raise ScreenTimeout(f"未配置组队难度 {目标副本}")

    # 1920×1080 参考画面中，难度滚轮的选中带中心为 y=452，行距约 68。
    center = 452
    confirmed = False
    for _ in range(14):
        frame = game.frame()
        if not frame.find("create_confirm"):
            raise ScreenTimeout("创建队伍弹窗已关闭，停止调整难度")
        rows = [(t.text.strip(), round(sum(p[1] for p in t.box) / len(t.box)))
                for t in frame.ocr((820, 275, 280, 350)) if t.confidence >= 0.8]
        hits = [y for text, y in rows if text == label]
        if len(hits) == 1 and abs(hits[0] - center) <= 22:
            if confirmed:
                game.log(f"创建队伍页已确认难度 {label} 位于选中行")
                return
            confirmed = True
            game.sleep(0.35)
            continue
        confirmed = False
        if len(hits) == 1:
            delta = center - hits[0]
        else:
            # 锁图标可能被识别成数字，不能据此将该行当成已解锁的目标。
            if any(text.startswith(label) and text != label for text, _ in rows):
                raise ScreenTimeout(f"组队难度{label}旁有额外标记，请检查是否已解锁")
            visible = [层名.index(text) for text, _ in rows if text in 层名]
            if not visible or len(hits) > 1:
                game.sleep(0.35)
                continue
            index = 层名.index(label)
            if min(visible) <= index <= max(visible):
                game.sleep(0.35)
                continue
            delta = 204 if index < min(visible) else -204
        start = center - delta // 2
        game.swipe(960, start, 960, start + delta, duration_ms=750)
        game.sleep(0.9)
    raise ScreenTimeout(f"创建队伍页未确认{label}位于选中行，已停止创建")


def 回到房间(game: Game, 奖励: str, 可建队: bool, 目标难度: str = "") -> None:
    入口 = ("souls_invite", "create_confirm", "create_team", "souls_floor") if 可建队 else ()
    while True:
        画面 = game.wait(奖励, "reinvite", *入口, "room", timeout=30).target
        if 画面 == "souls_invite":
            game.click("souls_invite", timeout=3, attempts=1)
            continue
        if 画面 == "create_confirm" and not game.visible("souls_private"):
            raise ScreenTimeout("请在创建队伍页选择不公开（仅邀请），再运行御魂")
        if 画面 == "create_confirm" and 目标难度:
            选择组队难度(game, 目标难度)
        if 画面 == "room":
            return
        if 画面 == "reinvite":
            game.click("checkbox", optional=True)
        game.click(画面, optional=True, page=画面 == 奖励)


def 邀请(game: Game, 空位: str, 昵称: str) -> None:
    if not game.click(空位, optional=True):
        return
    好友 = game.text(昵称, (476, 121, 962, 817), timeout=4)
    if not 好友:
        raise ScreenTimeout(f"邀请列表中未找到唯一好友 {昵称}")
    game.tap(*好友)
    game.click("invite_button", timeout=8)


def 等待满队(game: Game, 人数: int, 昵称: list[str], 识别队员: bool = False, 续局: bool = False) -> None:
    空位 = "duo_slot" if 人数 == 2 else "trio_slot"
    昵称区域 = (175, 145, 1680, 87)
    自动邀请 = all(昵称) and len(set(昵称)) == 人数 - 1
    if 续局:
        if 等待归队(game, 空位, 24) == "满队":
            game.log("已确认自动归队，直接挑战")
            return
    elif 识别队员 and not any(昵称):
        game.sleep(0.65)  # 等房间卡片加载，避免把入场动画判为满队
    # 房间标题会先于空位动画出现；先等空位渲染，避免只检查一次后永久跳过邀请。
    if 识别队员 or 自动邀请:
        for _ in range(24):
            frame = game.frame()
            if frame.find(空位):
                break
            game.sleep(0.25)
    if 识别队员 and not any(昵称) and game.visible(空位):
        with game.step("匹配并邀请本次队员", timeout=25):
            邀请本组(game, 空位)
    if 自动邀请 and game.visible(空位):
        game.sleep(2)
        for 名字 in 昵称:
            game.wait("room")
            if not game.visible(空位):
                break
            if 人数 == 3 and game.text(名字, 昵称区域):
                continue
            邀请(game, 空位, 名字)
            if 人数 == 3 and not game.text(名字, 昵称区域, timeout=12):
                raise ScreenTimeout(f"未确认 {名字} 入队")
    with game.step("确认房间和空位", timeout=40):
        while True:
            帧 = game.frame()
            if 帧.find("room") and not 帧.find(空位) and not 帧.find("souls_invite"):
                return
            game.sleep(0.3)


def 队长(
    game: Game,
    轮数: int,
    奖励: str,
    人数: int,
    昵称: list[str],
    可建队: bool,
    目标难度: str = "",
) -> int:
    单人 = 人数 == 1
    for 次数 in range(1, 轮数 + 1):
        if 单人:
            game.wait("souls_floor", timeout=30)
        else:
            with game.step(f"第 {次数} 轮 · 组队", timeout=150):
                回到房间(game, 奖励, 可建队, 目标难度)
                识别队员 = 奖励 == "souls_reward" and game.count > 1 and bool(game.group_id)
                等待满队(game, 人数, 昵称, 识别队员, 续局=奖励 == "souls_reward" and 次数 > 1)
        with game.step(f"第 {次数} 轮 · 挑战"):
            game.click("challenge", until="battle", timeout=20)
            if 奖励 == "souls_reward":
                while game.wait(奖励, "ready", timeout=180, interval=0.35).target == "ready":
                    game.click("ready", optional=True, random_offset=8, random_interval=(0.1, 0.22))
            else:
                game.wait(奖励, timeout=180, interval=0.5)
        with game.step(f"第 {次数} 轮 · 结算", timeout=150):
            if 单人:
                while game.wait(奖励, "souls_floor", timeout=30).target == 奖励:
                    game.click(奖励, optional=True, page=True)
            else:
                回到房间(game, 奖励, False)
    return 轮数


def _等队员画面(
    game: Game,
    奖励: str,
    候选: tuple[str, ...],
    *,
    页面: tuple[str, ...] = (),
    timeout: float = 30,
    interval: float = 0.25,
) -> str:
    """等待模板或新版文字界面；每 6 次检查一次 OCR，避免空等时频繁识图。"""
    for 次 in range(max(1, int(timeout / interval))):
        frame = game.frame()
        hit = frame.first(奖励, *候选)
        if hit is not None and isinstance(hit.target, str):
            return hit.target
        if 页面 and 次 % 6 == 0:
            current = 识别画面(frame)
            if current in 页面:
                return current
        game.sleep(interval)
    raise ScreenTimeout(f"等待画面超时 {(奖励, *候选)}")


def 队员(game: Game, 轮数: int, 奖励: str) -> int:
    邀请按钮 = ("auto_accept", "accept")
    下一场: tuple[str, ...] = ("room", "courtyard", "ready", "battle")
    if 奖励 == "souls_reward":
        下一场 += ("souls_home", "souls_map")
    with game.step("清理上次奖励", timeout=150):
        while _等队员画面(game, 奖励, (*邀请按钮, *下一场), 页面=("庭院", "探索"), timeout=30) == 奖励:
            game.click(奖励, optional=True, page=True)
    for 次数 in range(1, 轮数 + 1):
        with game.step(f"第 {次数} 轮 · 接受邀请并准备"):
            while True:
                画面 = _等队员画面(game, 奖励, (*邀请按钮, "ready", "battle"), timeout=180)
                if 画面 == 奖励:
                    break
                if 画面 == "battle":
                    game.sleep(0.5)
                else:
                    game.click(画面, optional=True)
        with game.step(f"第 {次数} 轮 · 结算", timeout=150):
            while True:
                画面 = _等队员画面(game, 奖励, (*邀请按钮, *下一场), 页面=("庭院", "探索"), timeout=30)
                if 画面 in 下一场 or 画面 in ("庭院", "探索"):
                    break
                game.click(画面, optional=True, page=画面 == 奖励)
    return 轮数
