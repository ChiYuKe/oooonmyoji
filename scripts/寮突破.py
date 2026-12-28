"""阴阳寮突破。优先打到 100%，出现已攻破后仍会挑战剩余对手。每位对手仅在失败后重试，耗尽后跳过，次数用完或无人可打时结束。"""

from scripts._guild import cards, pixels, same, stats
from src.oooonmyoji.devices.adb import AdbDevice
from src.oooonmyoji.devices.mumu import MumuDevice
from src.oooonmyoji.sdk import Game, Image, ScreenTimeout

寮页 = Image("assets/templates/realm/guild-tab.png", (1750, 510, 165, 245), 0.83)
已攻破 = Image("assets/templates/realm/guild-cleared.png", (235, 205, 310, 225), 0.85)
次数栏 = Image("assets/templates/realm/guild.png", (145, 785, 340, 150), 0.81)
滑块 = Image("assets/templates/realm/guild-thumb.png", (1650, 177, 127, 803), 0.78)
进攻 = Image("assets/templates/task_4-template.png", (575, 380, 1110, 695), 0.84)
失败 = Image("assets/templates/realm/retreat-loss.png", (930, 100, 660, 400), 0.75, ("assets/templates/realm/loss-alt.png",))
继续 = Image(
    "assets/templates/task_6-templates.png",
    (679, 917, 555, 163),
    0.79,
    ("assets/templates/wait_for_empty_party_slot_1-templates.png", "assets/templates/realm/realm-reward-continue.png"),
)


def _滑动(game, 回顶):
    start, end, ms = (275, 914, 130) if 回顶 else (860, 422, 720)
    device = getattr(game.context, "device", None)
    if isinstance(device, MumuDevice):
        # MuMu 原生接口只有点击，滑动走同一实例的 ADB。
        with AdbDevice(device.adb_serial, adb_path=device.adb_path, instance_id=device.instance_id) as adb:
            if (adb.width, adb.height) != (device.width, device.height):
                raise RuntimeError("ADB 与模拟器分辨率不一致")
            game.check()
            adb.swipe(*game.context.mapper.point(1100, start), *game.context.mapper.point(1100, end), ms)
    else:
        game.swipe(1100, start, 1100, end, ms)
    game.sleep(1.55 if 回顶 else 0.75)


def _读取(game):
    with game.step("读取击败次数和突破进度", timeout=18):
        error = "未找到阴阳寮突破列表"
        for _ in range(24):
            frame = game.frame()
            # 达到攻破线后左栏变暗，进度可能不足 100%，右侧仍有玩家。
            if frame.find(寮页) and (label := frame.find(次数栏)):
                a = pixels(game)
                try:
                    count, progress = stats(a, label.x - 321, label.y - 863)
                except ValueError as exc:
                    error = str(exc)
                else:
                    thumb = frame.find(滑块)
                    return count, progress, thumb.y if thumb else None, cards(a), bool(frame.find(已攻破))
            game.sleep(0.35)
        raise ScreenTimeout(error)


def _点击(game, x, y):
    game.tap(x, y, random_offset=10, random_interval=(0.10, 0.22))


def _挑战(game, x, y):
    _点击(game, x, y)
    try:
        hit = game.wait(进攻, timeout=3, interval=0.15)
    except ScreenTimeout:
        frame = game.frame()
        if not frame.find(寮页) or not frame.find(次数栏):
            raise
        game.log("对手不可进攻，跳过")
        return None
    _点击(game, hit.x, hit.y)
    # 等待进攻弹窗关闭，避免把进攻失败当成已经开战。
    game.sleep(0.8)
    if game.visible(进攻):
        game.sleep(2)
        if game.visible(进攻):
            _点击(game, 900, 167)
            game.sleep(0.5)
            return None
    result = game.wait(失败, 继续, 次数栏, timeout=300, interval=0.3)
    if result.target == 次数栏:
        return None
    lost = result.target == 失败
    if lost:
        game.sleep(1)
    with game.step("清理结算并返回寮突破", timeout=35):
        while True:
            frame = game.frame()
            if frame.find(失败):
                lost = True
                _点击(game, 960, 1030)
            elif hit := frame.find(继续):
                _点击(game, hit.x, hit.y)
            elif frame.find(寮页) and frame.find(次数栏):
                game.sleep(0.45)
                return not lost
            game.sleep(0.6)


def _结束(game, 原因, wins):
    game.log(f"{原因}，正常结束，本次击败 {wins} 人。", notify="guild_finished")
    return wins


def run(game: Game, 重试次数: int = 2) -> int:
    if 重试次数 < 0:
        raise ValueError("重试次数不能小于 0")
    # 名字图像跟随对手，避免把列表重排后的新对手当成刚才失败的人。
    skipped = []
    pending = []
    opponent = wins = exhausted = 0
    回顶 = True
    previous = last_stats = None
    stagnant = 0
    while True:
        count, progress, pos, visible, cleared = _读取(game)
        进度 = f"{progress:g}%" if progress is not None else "暂未识别"
        if last_stats != (count, progress):
            game.log(f"可挑战 {count}/6，突破进度 {进度}")
            last_stats = count, progress
        if progress == 100 or not count:
            return _结束(game, "阴阳寮已攻破，进度已达 100%" if progress == 100 else "没有挑战次数（0/6）", wins)
        if 回顶 and pos is not None and pos > 245:
            if previous is not None and pos >= previous - 2:
                raise ScreenTimeout("寮突破列表无法回到顶部")
            previous = pos
            _滑动(game, True)
            continue
        if 回顶:
            previous = None
            回顶 = False
        options = [c for c in visible if not any(same(c[2], old) for old in skipped)]
        if not options:
            if pos is not None and previous is not None and abs(pos - previous) <= 2:
                stagnant += 1
            else:
                stagnant = 0
            if pos is None or pos >= 914 or stagnant >= 2:
                if exhausted:
                    return _结束(game, "只剩未能击败的对手，重试次数已用尽", wins)
                if cleared:
                    return _结束(game, f"阴阳寮已攻破，已无可挑战对手，进度{进度}", wins)
                game.log("没有可挑战的对手，正常结束")
                return wins
            previous = pos
            _滑动(game, False)
            continue
        previous = None
        stagnant = 0
        # 优先重打失败的对手。暂时不在屏幕上时保留其编号和失败次数。
        retry = next(((idx, card) for idx, (name, _, _) in enumerate(pending) for card in options if same(card[2], name)), None)
        if retry is None:
            current = options[0]
            opponent += 1
            number, failures = opponent, 0
            target = current[2]
            title = f"寮突破 对手 {number} · 首次挑战"
        else:
            idx, current = retry
            target, number, failures = pending.pop(idx)
            title = f"寮突破 对手 {number} · 重试 {failures}/{重试次数}"
        with game.step(title, timeout=355):
            won = _挑战(game, *current[:2])
        if won is False and failures < 重试次数:
            pending.insert(0, (target, number, failures + 1))
            game.log(f"对手 {number} 挑战失败，准备重试 {failures + 1}/{重试次数}")
            continue
        if won:
            wins += 1
            game.log(f"击败对手 {number}，累计击败 {wins} 人")
        elif won is False:
            exhausted += 1
            game.log(f"对手 {number} 挑战失败，已重试 {failures} 次，本次运行跳过该对手")
        skipped.append(target)
