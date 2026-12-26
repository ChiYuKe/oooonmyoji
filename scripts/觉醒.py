"""三人觉醒。先选择副本与层数，队长进入协战房间。缺少昵称时手动组队。"""

from scripts._party import 队员, 队长
from src.oooonmyoji.sdk import Game


def run(game: Game, 轮数: int = 20, 队友一: str = "", 队友二: str = "", 单开角色: str = "队长") -> int:
    if 轮数 < 1 or game.count not in (1, 3) or 单开角色 not in ("队长", "队员"):
        raise ValueError("请指定单个角色或三个实例，并设置正整数轮数")
    game.load("party")
    if game.index > 0 or (game.count == 1 and 单开角色 == "队员"):
        return 队员(game, 轮数, "awakening_reward")
    return 队长(game, 轮数, "awakening_reward", 3, [队友一.strip(), 队友二.strip()], 可建队=False)
