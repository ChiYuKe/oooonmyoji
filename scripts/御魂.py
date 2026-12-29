"""单人或队长默认自动前往所选御魂层。选项包括 1～10 层、悲鸣、神罚和虚无。"""

from typing import Literal

from autoflow import Game, ScreenTimeout, multi_instance

from scripts._navigation import 尝试导航, 画面, 直回庭院, 选择层, 选择悲鸣, 选择特殊副本
from scripts._party import 队员, 队长
from scripts._souls import 清理登记, 登记


@multi_instance(independent=False)
def run(
    game: Game,
    轮数: int = 20,
    队友一: str = "",
    队友二: str = "",
    目标副本: Literal["1层", "2层", "3层", "4层", "5层", "6层", "7层", "8层", "9层", "10层", "悲鸣", "神罚", "虚无"] = "悲鸣",
    自动选层: bool = True,
) -> int:
    if 轮数 < 1 or game.count not in (1, 2, 3):
        raise ValueError("请设置正整数轮数并勾选 1 至 3 个实例")
    game.log(f"目标御魂副本参数：{目标副本}")
    game.load("party")
    with game.step("确认御魂起始画面", timeout=70):
        for _ in range(10):
            frame = game.frame()
            if frame.first(
                "room",
                "accept",
                "auto_accept",
                "ready",
                "battle",
                "souls_reward",
                "reinvite",
                "create_team",
                "create_confirm",
                "souls_invite",
            ):
                break
            if not game.index and not 自动选层:
                break
            if game.index > 0 and frame.find("souls_home"):
                break
            if not (frame.identify(画面) or frame.find(直回庭院)):
                game.sleep(0.35)
                continue
            if game.index > 0:
                尝试导航(game, frame, "庭院")
            else:
                尝试导航(game, frame, "八岐大蛇")
                if 目标副本 == "悲鸣":
                    game.wait("souls_floor", timeout=8)
                    选择悲鸣(game)
                elif 目标副本 in {"神罚", "虚无"}:
                    if 选择特殊副本(game, 目标副本):
                        raise ScreenTimeout("已跳转到虚无序章，请先完成“开启剧情”后再运行御魂")
                else:
                    选择层(game, 目标副本)
            break
        else:
            raise ScreenTimeout("未确认御魂起始画面，请返回庭院或探索地图")
    if game.index > 0:
        if not (队友一.strip() or 队友二.strip()) and game.group_id:
            try:
                with game.step("登记队员并等待组队"):
                    登记(game)
                return 队员(game, 轮数, "souls_reward")
            finally:
                清理登记(game)
        return 队员(game, 轮数, "souls_reward")

    人数 = game.count
    昵称 = [队友一.strip(), 队友二.strip()][: 人数 - 1]
    return 队长(game, 轮数, "souls_reward", 人数, 昵称, 可建队=True)
