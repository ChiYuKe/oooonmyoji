"""个人结界突破。每位对手算 1 局，攻破或重试耗尽后计数，投降和重试不另计。开启自动战斗后可从庭院、探索或任一突破页启动。勾选打9退4时，最后一人先投降4次再正常挑战。每格失败可重试0～2次，投降不计入重试。无票或只剩打不过的对手时结束。"""

from random import uniform

from autoflow import Game, Image, ScreenTimeout, multi_instance

from scripts._navigation import 个人选中, 尝试导航, 结界突破标题

# 模板包含十位的空白区，避免 10/30、20/30、30/30 的末位 0 被当作零票。
无票 = Image("assets/templates/realm/zero-tickets.png", (1705, 25, 84, 48), 0.95)
进攻 = Image("assets/templates/task_4-template.png", (380, 480, 1480, 600), 0.8)
继续 = Image(
    "assets/templates/task_6-templates.png",
    (679, 917, 555, 163),
    0.8,
    ("assets/templates/realm/realm-reward-continue.png",),
)
卡位 = [(x, y) for y in (308, 511, 714) for x in (459, 957, 1455)]
破印 = [
    Image("assets/templates/realm/realm-break-seal.png", (x + 91, y - 93, 180, 152), 0.72)
    for x, y in 卡位
]
战斗返回 = Image("assets/templates/realm/battle-back.png", (0, 0, 130, 120), 0.72)
退出提示 = Image("assets/templates/realm/retreat-title.png", (720, 385, 480, 175), 0.83)
确定 = Image("assets/templates/realm/retreat-confirm.png", (940, 550, 390, 210), 0.85)
失败 = Image(
    "assets/templates/realm/retreat-loss.png",
    (930, 100, 660, 400),
    0.75,
    ("assets/templates/realm/loss-alt.png",),
)
今日提示 = Image("assets/templates/realm/retry-today.png", (850, 485, 320, 120), 0.86)
空圆框 = Image("assets/templates/realm/retry-empty.png", (770, 485, 110, 115), 0.96)
重试提示 = Image("assets/templates/realm/retry-dialog.png", (730, 330, 460, 175), 0.85)
再次挑战 = Image("assets/templates/realm/retry.png", (1130, 610, 340, 335), 0.76)


def _点击(game: Game, x: int, y: int, dx: int, dy: int) -> None:
    game.tap(x, y, random_offset=(dx, dy), random_interval=(0.09, 0.22))


def _读面板(game: Game) -> tuple[tuple[int, ...], bool]:
    上次 = None
    with game.step("前往个人突破，等待九宫格稳定，清理结算奖励", timeout=50):
        while True:
            frame = game.frame()
            if hit := frame.find(继续):
                _点击(game, hit.x, hit.y, 25, 8)
                game.sleep(0.55)
                上次 = None
            elif frame.find(失败):
                _点击(game, 960, 1034, 25, 8)
                game.sleep(0.75)
                上次 = None
            elif frame.find(结界突破标题) and frame.find(个人选中):
                剩余 = tuple(i for i, 印 in enumerate(破印) if not frame.find(印))
                状态 = (剩余, bool(frame.find(无票)))
                if (剩余 or 状态[1]) and 状态 == 上次:
                    return 状态
                上次 = 状态
            else:
                # 战斗与结算之间可能短暂黑屏，继续等待原有结算处理。
                尝试导航(game, frame, "个人突破")
                上次 = None
            game.sleep(0.3)


def _投降(game: Game) -> None:
    with game.step("确认战斗已开始并退出", timeout=32):
        game.wait(战斗返回, timeout=12, interval=0.1)
        for _ in range(3):
            game.sleep(uniform(0.08, 0.18))
            frame = game.frame()
            if not frame.find(退出提示) and frame.find(战斗返回):
                game.key("BACK")
                game.log("已按返回键")
            try:
                game.wait(退出提示, timeout=1.3, interval=0.08)
            except ScreenTimeout:
                continue
            frame = game.frame()
            if frame.find(退出提示) and (hit := frame.find(确定)):
                _点击(game, hit.x, hit.y, 18, 9)
                game.wait(失败, timeout=16)
                game.log("已识别失败结算")
                game.sleep(uniform(0.85, 1.1))
                return
        raise ScreenTimeout("未识别到战斗退出提示和确定按钮")


def _开战(game: Game, i: int, 连战: bool) -> bool:
    if 连战:
        hit = game.wait(重试提示, 再次挑战, timeout=4, interval=0.12)
        if hit.target == 再次挑战:
            _点击(game, hit.x, hit.y, 16, 14)
        # 等新战斗，避免重复计算旧结算。兼容再次弹出进攻按钮。
        hit = game.wait(重试提示, 战斗返回, 进攻, timeout=10, interval=0.1)
        if hit.target == 重试提示:
            game.sleep(0.18)
            frame = game.frame()
            if not frame.find(重试提示):
                raise ScreenTimeout("再次挑战弹窗已变化")
            if frame.find(今日提示) and (box := frame.find(空圆框)):
                _点击(game, box.x, box.y, 5, 5)
                game.sleep(0.18)
            button = game.wait(确定, timeout=2)
            _点击(game, button.x, button.y, 18, 9)
            hit = game.wait(战斗返回, 进攻, timeout=12, interval=0.1)
        if hit.target == 战斗返回:
            return True
    else:
        _点击(game, *卡位[i], 21, 13)
        hit = game.wait(无票, 进攻, timeout=6, interval=0.12)
        if hit.target == 无票:
            return False
    _点击(game, hit.x, hit.y, 21, 10)
    return True


def _票尽结束(game: Game, 完成: int) -> int:
    game.log(f"没有票，突破券已用完（0/30），正常结束，已完成 {完成} 局")
    return 完成

@multi_instance(independent=True)
def run(game: Game, 局数: int = 30, 重试次数: int = 2, 是否打9退4: bool = True) -> int:
    if not 0 <= 重试次数 <= 2:
        raise ValueError("重试次数应为 0 到 2")
    if 局数 < 1:
        raise ValueError("局数至少为 1")
    剩余, 票尽 = _读面板(game)
    if 票尽:
        return _票尽结束(game, 0)
    完成 = 0
    跳过: set[int] = set()
    while 完成 < 局数 and 剩余:
        i = next((格 for 格 in 剩余 if 格 not in 跳过), None)
        if i is None:
            格号 = "、".join(str(格 + 1) for 格 in 剩余)
            game.log(f"已完成{完成}局，仅剩第{格号}格未攻破，已达到重试上限，自动停止。", notify="realm_exhausted")
            return 完成
        最后 = len(剩余) == 1
        连战 = False
        if 最后 and 是否打9退4:
            for 次 in range(1, 5):
                with game.step(f"第{完成 + 1}/{局数}局 第{i + 1}格 投降{次}/4", timeout=105):
                    if not _开战(game, i, 连战):
                        return _票尽结束(game, 完成)
                    _投降(game)
                    连战 = True
                    game.log(f"第{i + 1}格已确认失败，累计{次}/4")
        for 次 in range(重试次数 + 1):
            操作 = "正常挑战" if 次 == 0 else f"重试 {次}/{重试次数}"
            with game.step(f"第{完成 + 1}/{局数}局 第{i + 1}格 {操作}", timeout=365):
                if not _开战(game, i, 连战):
                    return _票尽结束(game, 完成)
                game.wait(继续, 失败, timeout=300, interval=0.35)
                新页, 票尽 = _读面板(game)
                连战 = False
                if 票尽:
                    return _票尽结束(game, 完成 + 1)
                if 新页 == 剩余:
                    if 次 == 重试次数:
                        跳过.add(i)
                        game.log(f"第{i + 1}格未攻破，已重试 {次} 次，本页跳过")
                    else:
                        game.log(f"第{i + 1}格挑战失败，准备重试 {次 + 1}/{重试次数}")
                    continue
                预期 = tuple(range(9)) if 最后 else tuple(格 for 格 in 剩余 if 格 != i)
                if 新页 != 预期:
                    raise RuntimeError("九宫格变化与预期不符，停止")
                剩余 = 新页
                break
        完成 += 1
        game.log(f"已完成 {完成}/{局数} 局")
        if 最后 and i not in 跳过:
            跳过.clear()
    return 完成
