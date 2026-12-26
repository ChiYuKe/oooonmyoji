"""Deterministic offline execution with named matches or real screenshot frames."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any

from ..devices.coordinates import CoordinateMapper
from ..devices.protocol import DeviceFrame
from ..exceptions import CancelledError
from ..vision.ocr import OcrResult
from .game import Game
from .vision import Box, Frame, Match, Target

Observation = Mapping[Target, tuple[int, int]] | DeviceFrame | Path


class _Device:
    def __init__(self, root: Path, frames: Iterable[Observation], ocr: Iterable[list[OcrResult]]) -> None:
        self.template_root = root
        self.frames = iter(frames)
        self.ocr_results = iter(ocr)
        self.mapper = CoordinateMapper(1920, 1080, 1920, 1080)
        self.current: Observation | None = None
        self.last_frame: DeviceFrame | None = None
        self.cancelled = False
        self.taps: list[tuple[int, int]] = []
        self.logs: list[dict[str, Any]] = []
        self.captures = 0
        self.time = 0.0

    def advance(self, duration: float) -> None:
        self.time += duration

    def check_cancelled(self) -> None:
        if self.cancelled:
            raise CancelledError("replay cancelled")

    def observe(self) -> Observation:
        self.captures += 1
        current = next(self.frames, self.current)
        if current is None:
            raise ValueError("replay requires at least one frame")
        if isinstance(current, Path):
            import cv2
            import numpy as np

            pixels = cv2.imdecode(np.frombuffer(current.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
            if pixels is None:
                raise ValueError(f"cannot decode {current}")
            current = DeviceFrame(pixels.shape[1], pixels.shape[0], pixels)
        if isinstance(current, DeviceFrame):
            if self.last_frame and (current.width, current.height) != (self.last_frame.width, self.last_frame.height):
                raise ValueError("replay resolution changed")
            self.mapper = CoordinateMapper(1920, 1080, current.width, current.height)
            self.last_frame = current
        self.current = current
        return current

    def capture(self) -> DeviceFrame:
        if not isinstance(self.current, DeviceFrame):
            raise ValueError("pixel access requires screenshot frames")
        return self.current

    def tap(self, x: int, y: int) -> None:
        self.taps.append((x, y))

    def ocr(self, *, roi: Box) -> list[OcrResult]:
        return next(self.ocr_results, [])

    def ocr_current(self, *, roi: Box) -> list[OcrResult]:
        return self.ocr(roi=roi)

    def log(self, message: str, **fields: Any) -> None:
        self.logs.append({"message": message, **fields})


class Replay(Game):
    """One sample per capture. Hold the last sample until timeout. No real device I/O."""

    def __init__(
        self,
        frames: Iterable[Observation],
        *,
        root: Path | None = None,
        ocr: Iterable[list[OcrResult]] = (),
        timeout: float = 300,
        index: int = 0,
        count: int = 1,
    ) -> None:
        self.device = _Device(root or Path.cwd(), frames, ocr)
        self.steps: list[dict[str, Any]] = []
        self._last_observation: Frame | None = None
        self.taps = self.device.taps
        self.saved: dict[str, Observation] = {}
        super().__init__(
            self.device, clock=lambda: self.device.time, sleeper=self.device.advance, on_step=self.steps.append, timeout=timeout, index=index, count=count
        )

    @property
    def elapsed(self) -> float:
        return self.device.time

    def cancel(self) -> None:
        self.device.cancelled = True

    def save_frame(self, name: str) -> Path:
        self.check()
        current = self.device.current
        self.saved[name] = current if current is not None else self.device.observe()
        return Path(name)

    def _capture(self) -> Frame:
        previous = self.device.current
        current = self.device.observe()
        if current is previous and self._last_observation is not None:
            return self._last_observation
        if isinstance(current, Mapping):
            snapshot = dict(current)

            def lookup(target: Target) -> Match | None:
                point = snapshot.get(target)
                return Match(target, point[0], point[1], 1.0) if point is not None else None

            self._last_observation = Frame(lookup)
        else:
            self._last_observation = super()._capture()
        return self._last_observation
