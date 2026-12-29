"""御魂和觉醒共用的房间、邀请和结算操作。"""

from autoflow import Game, ScreenTimeout

from scripts._souls import 等待归队, 自动邀请 as 邀请本组


def 回到房间(game: Game, 奖励: str, 可建队: bool) -> None:
    入口 = ("souls_invite", "create_confirm", "create_team", "souls_floor") if 可建队 else ()
    while True:
        画面 = game.wait(奖励, "reinvite", *入口, "room", timeout=30).target
        if 画面 == "souls_invite":
            game.click("souls_invite", timeout=3, attempts=1)
            continue
        if 画面 == "create_confirm" and not game.visible("souls_private"):
            raise ScreenTimeout("请在创建队伍页选择不公开（仅邀请），再运行御魂")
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


def 队长(game: Game, 轮数: int, 奖励: str, 人数: int, 昵称: list[str], 可建队: bool) -> int:
    单人 = 人数 == 1
    for 次数 in range(1, 轮数 + 1):
        if 单人:
            game.wait("souls_floor", timeout=30)
        else:
            with game.step(f"第 {次数} 轮 · 组队", timeout=150):
                回到房间(game, 奖励, 可建队)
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


def 队员(game: Game, 轮数: int, 奖励: str) -> int:
    邀请按钮 = ("auto_accept", "accept")
    下一场: tuple[str, ...] = ("room", "courtyard", "ready", "battle")
    if 奖励 == "souls_reward":
        下一场 += ("souls_home", "souls_map")
    with game.step("清理上次奖励", timeout=150):
        while game.wait(奖励, *邀请按钮, *下一场, timeout=30).target == 奖励:
            game.click(奖励, optional=True, page=True)
    for 次数 in range(1, 轮数 + 1):
        with game.step(f"第 {次数} 轮 · 接受邀请并准备"):
            while True:
                画面 = game.wait(奖励, *邀请按钮, "ready", "battle", timeout=180).target
                if 画面 == 奖励:
                    break
                if 画面 == "battle":
                    game.sleep(0.5)
                else:
                    game.click(画面, optional=True)
        with game.step(f"第 {次数} 轮 · 结算", timeout=150):
            while True:
                画面 = game.wait(奖励, *邀请按钮, *下一场, timeout=30).target
                if 画面 in 下一场:
                    break
                game.click(画面, optional=True, page=画面 == 奖励)
    return 轮数
