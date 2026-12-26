"""活动副本单开。挑战后等待结算，确认回到挑战页才计数。"""

from src.oooonmyoji.sdk import Game, Image

挑战 = Image("assets/templates/task_1-template.png", (1539, 785, 381, 295))
结算 = Image("assets/templates/task_3-templates.png", (678, 566, 555, 437))


def run(game: Game, 轮数: int = 20) -> int:
    if 轮数 < 1 or game.count != 1:
        raise ValueError("请选择一个实例，轮数至少为 1")
    for 次数 in range(1, 轮数 + 1):
        with game.step(f"第 {次数} 轮", timeout=330):
            game.click(挑战, timeout=8)
            game.wait(结算, timeout=300, interval=0.5)
            game.click(结算, until=挑战, timeout=8)
    return 轮数
