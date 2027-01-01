"""多开御魂在本次任务内交换队员头像和昵称特征，无需填写昵称或调用 OCR。"""

import io
from pathlib import Path

import cv2
import numpy as np

from autoflow import Game, Image, ScreenTimeout

from scripts._navigation import 识别画面


def _特征(a: np.ndarray) -> tuple[np.ndarray, np.ndarray] | None:
    avatar = a[45:124, 40:124].copy()
    return _清理昵称(avatar, a[48:79, 195:420].min(2) > 148)


def _清理昵称(avatar: np.ndarray, mask: np.ndarray) -> tuple[np.ndarray, np.ndarray] | None:
    # 庭院头像框的高光会扫过昵称，去除贴边的反光块，保留完整文字。
    name = mask.astype(np.float32)
    _, labels, stats, _ = cv2.connectedComponentsWithStats(mask.astype(np.uint8))
    for i, (_, y, _, h, area) in enumerate(stats[1:], 1):
        if (y == 0 or y + h == name.shape[0]) and area >= 35:
            name[labels == i] = 0
    cols = np.flatnonzero(name.any(0))
    if not len(cols) or cols[-1] < 20:
        return None
    return avatar, name[:, : cols[-1] + 1].copy()


def _匹配(a: np.ndarray, avatar: np.ndarray, name: np.ndarray) -> tuple[int, int] | None:
    # 仅搜索好友面板可见区域，同时核验同一行头像与昵称。
    hits: list[tuple[int, int]] = []
    # 两处字体笔画粗细不同，轻微平滑后再匹配。
    names = [cv2.GaussianBlur(cv2.resize(name, None, fx=z, fy=z), (3, 3), 0) for z in (1.08, 1.10, 1.11, 1.12, 1.14)]
    for x in (526, 960):
        area = a[270:752, x : x + 141]
        best = None
        for scale in (0.60, 0.61, 0.62, 0.63, 0.64, 0.65):
            tile = cv2.resize(avatar, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
            scores = cv2.matchTemplate(area, tile, cv2.TM_CCOEFF_NORMED)
            for row in np.flatnonzero(scores.max(axis=1) >= 0.60):
                if best is not None and abs(row - best) < 50:
                    continue
                y = int(row) + 270
                text = (a[y - 7 : y + 48, x + 130 : x + 412].min(2) < 140).astype(np.float32)
                text = cv2.GaussianBlur(text, (3, 3), 0)
                confidence = max(cv2.matchTemplate(text, variant, cv2.TM_CCOEFF_NORMED).max() for variant in names)
                if confidence >= 0.50:
                    best = row
                    if not any(px == x + 200 and abs(py - y - 24) < 50 for px, py in hits):
                        hits.append((x + 200, y + 24))
    return hits[0] if len(hits) == 1 else None


def _键名(index: int) -> str:
    return f"souls-{index}.npz"


def 文件(game: Game, index: int) -> Path:
    return game.shared_file(_键名(index))


def 清理登记(game: Game) -> None:
    game.clear_shared(_键名(game.index))


def 登记(game: Game) -> None:
    frame = game.frame()
    if frame.first("room", "accept", "auto_accept", "ready", "battle", "souls_reward"):
        return
    if frame.find("souls_map"):
        game.tap(60, 56, random_offset=10)
        game.wait("souls_home", timeout=10)
        game.sleep(0.55)
    if not game.visible("souls_home"):
        # 新版探索灯笼会摆动，单帧 OCR 偶尔识别不到；多给几帧避免队员直接放弃登记。
        for _ in range(20):
            if 识别画面(game.frame()) == "庭院":
                break
            game.sleep(0.3)
        else:
            game.log("未识别到庭院，等待手动邀请")
            return
    samples: list[np.ndarray] = []
    last_image: np.ndarray | None = None
    for _ in range(5):
        frame = game.frame()
        last_image = frame.bgr()
        samples.append(last_image[48:79, 195:420].min(2) > 148)
        game.sleep(0.12)
    if not samples or last_image is None:
        return
    features = _清理昵称(last_image[45:124, 40:124].copy(), np.mean(samples, axis=0) >= 0.6)
    if features is not None:
        buffer = io.BytesIO()
        np.savez(buffer, avatar=features[0], name=features[1])
        game.share(_键名(game.index), buffer.getvalue())
        game.log("已登记本轮队员，等待队长邀请")


def 等待归队(game: Game, slot: str, 检查次数: int) -> str:
    """连续两帧满队才放行，邀请弹窗优先于其后的房间。"""
    stable = False
    for _ in range(检查次数):
        frame = game.frame()
        if frame.find("souls_invite"):
            return "邀请"
        full = bool(frame.find("room") and frame.find("challenge") and not frame.find(slot))
        if full and stable:
            return "满队"
        stable = full
        game.sleep(0.25)
    return "等待"


def _打开邀请(game: Game, slot: str) -> bool:
    for _ in range(2):
        frame = game.frame()
        if frame.find("souls_invite"):
            return True
        if not frame.find("room") or not frame.find(slot):
            return False
        if not game.click(slot, optional=True, page=True):
            return False
        state = 等待归队(game, slot, 12)
        if state == "邀请":
            return True
        if state == "满队":
            game.log("队员已自动归队，跳过补邀")
            return False
    game.log("邀请弹窗未出现，继续检查队员是否已归队")
    return False


def 自动邀请(game: Game, slot: str) -> None:
    keys = [_键名(i) for i in range(1, game.count)]
    payloads: list[bytes] = []
    for _ in range(24):
        raws = [game.read_shared(key) for key in keys]
        if all(raw is not None for raw in raws):
            payloads = [raw for raw in raws if raw is not None]
            break
        game.sleep(0.25)
    else:
        game.log("未收齐队员信息，请在游戏中手动组队")
        return
    if not _打开邀请(game, slot):
        return
    game.sleep(0.6)
    if not game.visible("souls_invite"):
        return
    members: list[tuple[np.ndarray, np.ndarray]] = []
    for raw in payloads:
        with np.load(io.BytesIO(raw), allow_pickle=False) as data:
            members.append((data["avatar"], data["name"]))
    for attempt in range(5):
        frame = game.frame()
        if not frame.find("souls_invite"):
            return
        a = frame.bgr()
        points: list[tuple[int, int]] = []
        for i, features in enumerate(members, 1):
            point = _匹配(a, *features)
            if point is None or point in points:
                game.log(f"队员 {i} 未唯一匹配，第 {attempt + 1}/5 次")
                break
            points.append(point)
        if len(points) == len(members):
            break
        game.sleep(0.45)
    else:
        game.log("好友列表未能匹配全部队员，请手动邀请")
        return
    for x, y in points:
        if not game.visible("souls_invite"):
            return
        game.tap(x, y, random_offset=20, random_interval=(0.1, 0.5))
        game.sleep(0.25)
    frame = game.frame()
    if not frame.find("souls_invite"):
        return
    for x, y in points:
        tick = Image(game.images["souls_tick"].template, (x + 145, y - 78, 115, 106), 0.82)
        if not frame.find(tick):
            raise ScreenTimeout("未确认所有队员选中，未发送邀请")
    game.click("invite_button", timeout=5, attempts=1)
    game.log(f"已邀请 {len(points)} 名本次选中的队员")
