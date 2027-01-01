"""开启「仅测试选层」后，各实例独立前往目标层，确认后停止，不组队、不挑战。"""

from typing import Literal

from autoflow import Game, ScreenTimeout, multi_instance

from scripts._navigation import 尝试导航, 识别画面, 直回庭院, 选择层, 选择悲鸣, 选择特殊副本
from scripts._party import 选择组队难度, 队员, 队长
from scripts._souls import 清理登记, 登记


@multi_instance(independent=False)
def run(
    game: Game,
    轮数: int = 20,
    队友一: str = "",
    队友二: str = "",
    目标副本: Literal["1层", "2层", "3层", "4层", "5层", "6层", "7层", "8层", "9层", "10层", "悲鸣", "神罚", "虚无"] = "悲鸣",
    自动选层: bool = True,
    仅测试选层: bool = False,
) -> int:
    if (not 仅测试选层 and 轮数 < 1) or game.count not in (1, 2, 3):
        raise ValueError("请设置正整数轮数并勾选 1 至 3 个实例")
    game.log(f"目标御魂副本参数：{目标副本}")
    game.load("party")
    with game.step("确认御魂起始画面", timeout=70):
        for _ in range(10):
            frame = game.frame()
            if 仅测试选层 and frame.find("create_confirm"):
                选择组队难度(game, 目标副本)
                break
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
                if 仅测试选层:
                    raise ScreenTimeout("当前在组队或战斗界面，请先返回庭院再测试选层")
                break
            if not 仅测试选层 and not game.index and not 自动选层:
                break
            if not 仅测试选层 and game.index > 0 and frame.find("souls_home"):
                break
            if not (识别画面(frame) or frame.find(直回庭院)):
                game.sleep(0.35)
                continue
            if game.index > 0 and not 仅测试选层:
                尝试导航(game, frame, "庭院")
            else:
                尝试导航(game, frame, "八岐大蛇")
                if 目标副本 == "悲鸣":
                    选择悲鸣(game)
                elif 目标副本 in {"神罚", "虚无"}:
                    if 选择特殊副本(game, 目标副本) and not 仅测试选层:
                        raise ScreenTimeout("已跳转到虚无序章，请先完成“开启剧情”后再运行御魂")
                else:
                    选择层(game, 目标副本)
            break
        else:
            raise ScreenTimeout("未确认御魂起始画面，请返回庭院或探索地图")
    if 仅测试选层:
        game.log(f"选层测试结束：{目标副本}，未发起挑战")
        return 0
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
    return 队长(game, 轮数, "souls_reward", 人数, 昵称, 可建队=True, 目标难度=目标副本)
