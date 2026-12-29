"""阴阳寮突破的次数、进度和对手卡片识别。"""

from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np

_模板路径: dict[str, str] = {
    "guild-percent": "assets/templates/realm/guild-percent.png",
    "guild-percent-filled": "assets/templates/realm/guild-percent-filled.png",
    "task_2-templates": "assets/templates/task_2-templates.png",
    "task_2-template": "assets/templates/task_2-template.png",
}


def _shape(mask: np.ndarray) -> np.ndarray:
    x, y, w, h = cv2.boundingRect(mask)
    if not h:
        raise ValueError("数字为空")
    return cv2.resize(mask[y : y + h, x : x + w].astype(np.float32), (20, 30))


@lru_cache(maxsize=1)
def _digits() -> np.ndarray:
    samples: list[np.ndarray] = []
    for font in (cv2.FONT_HERSHEY_SIMPLEX, cv2.FONT_HERSHEY_DUPLEX, cv2.FONT_HERSHEY_PLAIN):
        for thickness in (1, 2, 3):
            for n in range(10):
                mask = np.zeros((55, 50), np.uint8)
                cv2.putText(mask, str(n), (4, 45), font, 1.4, (1,), thickness)
                samples.append(_shape(mask))
    return np.stack(samples)


def _number(mask: np.ndarray) -> int:
    h, w = mask.shape
    if w < h * 0.44:
        return 1
    glyph = _shape(mask)
    scores = np.sum(_digits() * glyph, axis=(1, 2)) * 2 / (np.sum(_digits(), axis=(1, 2)) + glyph.sum())
    if scores.max() < 0.43:
        raise ValueError("数字不清晰")
    # 区分下半部轮廓相似的 5/6 和 3/8。
    holes = cv2.connectedComponents(np.pad(1 - mask, 1, constant_values=1))[0] - 2
    n = int(scores.argmax() % 10)
    if n in (5, 6):
        return 6 if holes else 5
    if n in (3, 8):
        return 8 if holes >= 2 else 3
    return n


def _parts(mask: np.ndarray) -> list[np.ndarray]:
    components = cv2.connectedComponentsWithStats(mask)[2][1:]
    return [mask[y : y + h, x : x + w] for x, y, w, h, area in sorted(components, key=lambda b: b[0]) if area >= 7 and h >= 2]


def stats(a: np.ndarray, dx: int = 0, dy: int = 0) -> tuple[int, float | None]:
    # 只取击败次数与进度数字，避免奖励数量、恢复倒计时混入。
    region = a[842 + dy : 884 + dy, 409 + dx : 477 + dx].max(2)
    # 已攻破后整块面板变暗，按当前数字和背景的对比度分离笔画。
    _, mask = cv2.threshold(region, 0, 1, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)
    chars = _parts(mask)
    if len(chars) != 3 or min(c.shape[0] for c in chars) < 18:
        raise ValueError("未识别到击败次数")
    count = _number(chars[0])
    if count > 6 or _number(chars[2]) != 6:
        raise ValueError("击败次数不在 0 到 6 之间")
    try:
        return count, _progress(a)
    except ValueError:
        # 进度只作展示和满进度判断。次数识别错误仍交给调用方重读。
        return count, None


def _progress(a: np.ndarray) -> float:
    region = a[558:619, 290:485]
    _, score, _, (end, y) = max(
        (
            cv2.minMaxLoc(cv2.matchTemplate(region, _template(name), cv2.TM_CCOEFF_NORMED))
            for name in ("guild-percent", "guild-percent-filled")
        ),
        key=lambda hit: hit[1],
    )
    if score < 0.74:
        raise ValueError("未识别到进度百分号")
    mask = (region[y + 2 : y + 33, :end].min(2) > 135).astype(np.uint8)
    # 进度条的发光竖线会穿过数字区域，数字本身不接触上边缘。
    for x in np.flatnonzero(mask[0]):
        if mask[0, x]:
            cv2.floodFill(mask, None, (int(x), 0), (0,))  # type: ignore[call-overload]
    edges = np.flatnonzero(np.diff(np.r_[0, mask.any(axis=0), 0]))
    digits = ""
    for lo, hi in edges.reshape(-1, 2):
        glyph = mask[:, lo:hi]
        _, top, _, h = cv2.boundingRect(glyph)
        # 亮边被数字遮挡时会留下独立细线。真实数字 1 也有至少 5 像素宽。
        if h >= 17 and hi - lo >= 5:
            digits += str(_number(glyph[top : top + h]))
        elif top > 18 and digits and hi - lo >= 2:
            digits += "."
    percentage = float(digits)
    if not 0 <= percentage <= 100:
        raise ValueError("进度超出范围")
    return percentage


@lru_cache(maxsize=8)
def _template(name: str) -> np.ndarray:
    file = Path(__file__).resolve().parents[1] / _模板路径[name]
    return cv2.imdecode(np.frombuffer(file.read_bytes(), np.uint8), cv2.IMREAD_COLOR)


def cards(a: np.ndarray) -> list[tuple[int, int, np.ndarray]]:
    # 奖章与空槽的纵坐标一致。只读取姓名和头像都可见的卡片。
    result: list[tuple[int, int, np.ndarray]] = []
    for x in (630, 1136):
        strip = a[260:975, x + 130 : x + 456]
        rows: list[int] = []
        for name in ("task_2-templates", "task_2-template"):
            scores = cv2.matchTemplate(strip, _template(name), cv2.TM_CCOEFF_NORMED)
            peaks = scores.max(axis=1)
            for y in np.where(peaks > 0.78)[0]:
                if not any(abs(y - r) < 60 for r in rows):
                    rows.append(int(y))
        for r in rows:
            y = r + 260 + 31
            if y < 307:
                continue
            # 破印卡与战斗中的卡片整体变暗，不能仅凭奖章判断。
            crop = a[y - 100 : y - 48, x + 133 : x + 434]
            if np.median(crop[:, :, 2]) < 183:
                continue
            gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
            if gray.std() < 7:
                continue
            result.append((x + 235, y - 46, gray))
    return sorted(result, key=lambda c: (round(c[1] / 15), c[0]))


def same(a: np.ndarray, b: np.ndarray) -> bool:
    # 允许滑动停下后几个像素的纵向误差。
    return bool(cv2.matchTemplate(a, b[9:-9, 3:-3], cv2.TM_CCOEFF_NORMED).max() > 0.94)
