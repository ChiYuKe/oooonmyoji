"""Single-frame observations and per-instance template matching."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from ..devices.coordinates import Rect
from ..exceptions import VisionError
from ..vision.image import frame_to_bgr

Box = tuple[int, int, int, int]


@dataclass(frozen=True)
class Image:
    template: str
    roi: Box | None = None
    threshold: float = 0.85
    alternatives: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        if not isinstance(self.alternatives, tuple) or not all(isinstance(path, str) and path for path in (self.template, *self.alternatives)):
            raise ValueError("expected a template path and a tuple of alternative paths")
        if not math.isfinite(self.threshold) or not 0 <= self.threshold <= 1:
            raise ValueError(f"invalid threshold for {self.template}")
        if self.roi is not None:
            if (
                not isinstance(self.roi, tuple)
                or len(self.roi) != 4
                or not all(type(v) is int for v in self.roi)
                or min(self.roi[:2]) < 0
                or min(self.roi[2:]) <= 0
            ):
                raise ValueError(f"invalid ROI for {self.template}")


Target = str | Image


@dataclass(frozen=True)
class Match:
    target: Target
    x: int
    y: int
    confidence: float


class Frame:
    """A single observation. Multiple checks on it never trigger another capture."""

    def __init__(self, lookup: Callable[[Target], Match | None]):
        self._lookup = lookup
        self.results: dict[Target, Match | None] = {}

    def find(self, target: Target) -> Match | None:
        if target not in self.results:
            self.results[target] = self._lookup(target)
        return self.results[target]

    def first(self, *targets: Target) -> Match | None:
        for target in targets:
            if hit := self.find(target):
                return hit
        return None


class Vision:
    def __init__(self, context: Any, check: Callable[[], None]) -> None:
        self.context = context
        self.check = check
        self.root = Path(context.template_root).resolve()
        self.images: dict[str, Image] = {}
        self._templates: dict[str, Any] = {}

    def capture(self) -> Frame:
        pixels = frame_to_bgr(self.context.capture())
        return Frame(lambda target: self._match(pixels, target))

    def load(self, catalog: str) -> None:
        """Optional named image library. Scripts may also pass Image objects directly."""
        if not catalog.replace("-", "_").isidentifier():
            raise ValueError(f"invalid library name: {catalog}")
        path = self.root / "assets" / "screens" / f"{catalog}.json"
        definitions = json.loads(path.read_text("utf-8-sig"))
        if not isinstance(definitions, dict):
            raise ValueError(f"{path.name} must contain an object")
        images = {}
        for key, entry in definitions.items():
            try:
                if not isinstance(entry, dict) or ("templates" in entry) == ("template" in entry):
                    raise ValueError("specify template or templates")
                files = entry["templates"] if "templates" in entry else [entry["template"]]
                if not isinstance(files, list) or not files:
                    raise ValueError("templates must be a nonempty list")
                roi = tuple(entry["roi"]) if "roi" in entry else None
                images[key] = Image(files[0], roi, entry.get("threshold", 0.85), tuple(files[1:]))
            except (ValueError, TypeError) as exc:
                raise ValueError(f"{path.name} / {key}: {exc}") from exc
        self.images.update(images)

    def _template(self, name: str) -> Any:
        if name not in self._templates:
            import cv2
            import numpy as np

            path = (self.root / name).resolve()
            if not path.is_relative_to(self.root):
                raise VisionError(f"template outside project: {name}")
            tile = cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
            if tile is None:
                raise VisionError(f"unreadable template: {name}")
            mapper = self.context.mapper
            if (mapper.scale_x, mapper.scale_y) != (1, 1):
                tile = cv2.resize(tile, None, fx=mapper.scale_x, fy=mapper.scale_y, interpolation=cv2.INTER_AREA)
            self._templates[name] = tile
        return self._templates[name]

    def _match(self, pixels: Any, target: Target) -> Match | None:
        import cv2

        self.check()
        image = self.images[target] if isinstance(target, str) else target
        mapper = self.context.mapper
        x, y = 0, 0
        if image.roi:
            x, y, w, h = mapper.rect(Rect(*image.roi)).as_tuple()
            if min(x, y) < 0 or min(w, h) <= 0 or x + w > pixels.shape[1] or y + h > pixels.shape[0]:
                raise VisionError(f"invalid ROI: {target}")
            pixels = pixels[y : y + h, x : x + w]
        for name in (image.template, *image.alternatives):
            tile = self._template(name)
            th, tw = tile.shape[:2]
            if th > pixels.shape[0] or tw > pixels.shape[1]:
                raise VisionError(f"template larger than ROI: {name}")
            _, score, _, (dx, dy) = cv2.minMaxLoc(cv2.matchTemplate(pixels, tile, cv2.TM_CCOEFF_NORMED))
            if score >= image.threshold:
                return Match(target, round((x + dx + tw / 2) / mapper.scale_x), round((y + dy + th / 2) / mapper.scale_y), score)
        return None
