"""Keep local CPU OCR available for existing replay callers."""

from collections.abc import Iterable
from pathlib import Path

from autoflow.sdk.testing import Observation, Replay as PortableReplay
from autoflow.vision.paddle import OcrResult, SharedOcrPool as PaddleOcrEngine


class Replay(PortableReplay):
    def __init__(
        self, frames: Iterable[Observation], *, root: Path | None = None,
        ocr: Iterable[list[OcrResult]] | None = None, timeout: float = 300,
        index: int = 0, count: int = 1, reference: tuple[int, int] = (1920, 1080),
    ) -> None:
        super().__init__(
            frames, root=root, ocr=ocr, timeout=timeout, index=index, count=count,
            reference=reference, engine_factory=lambda: PaddleOcrEngine(use_gpu=False, timeout_seconds=90),
        )
