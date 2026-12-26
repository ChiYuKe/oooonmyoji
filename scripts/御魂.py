"""双开或三开御魂。第一个实例是队长，其余为队员。单开时可指定角色。"""

from scripts._party import 队员, 队长
from src.oooonmyoji.sdk import Game


def run(game: Game, 轮数: int = 20, 队友一: str = "", 队友二: str = "", 单开角色: str = "队长", 单开队伍人数: int = 2) -> int:
    if 轮数 < 1 or game.count > 3 or 单开角色 not in ("队长", "队员") or 单开队伍人数 not in (2, 3):
        raise ValueError("请设置正整数轮数、队长或队员角色，以及两人或三人队伍")
    game.load("party")
    if game.index > 0 or (game.count == 1 and 单开角色 == "队员"):
        return 队员(game, 轮数, "souls_reward")

    人数 = game.count if game.count > 1 else 单开队伍人数
    昵称 = [队友一.strip(), 队友二.strip()][: 人数 - 1]
    return 队长(game, 轮数, "souls_reward", 人数, 昵称, 可建队=True)
