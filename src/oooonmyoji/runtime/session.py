"""Device, recognition and artifact services for a single task."""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any, Callable, Sequence

from ..devices.coordinates import CoordinateMapper, Rect
from ..devices.protocol import DeviceBackend, DeviceFrame, frame_from_backend
from ..exceptions import CancelledError, DeviceError
from ..vision.image import crop_frame, write_frame
from ..vision.ocr import OcrEngine, OcrResult
from ..vision.template import TemplateMatch, TemplateMatcher
from .logging import EventLogger
from .retry import retry_call


class DeviceSession:
    def __init__(
        self,
        *,
        device: DeviceBackend,
        mapper: CoordinateMapper,
        template_matcher: TemplateMatcher,
        ocr_engine: OcrEngine | None,
        artifact_dir: Path,
        template_root: Path | None,
        logger: EventLogger,
        cancel_event: threading.Event | Any | None = None,
        capture_attempts: int = 3,
        ocr_attempts: int = 2,
        retry_base_delay: float = 0.25,
        retry_max_delay: float = 3.0,
        run_id: str | None = None,
        instance_id: str | None = None,
        live_view: Any | None = None,
        signals_dir: Path | None = None,
        log_sink: Callable[[str, dict[str, Any]], None] | None = None,
    ) -> None:
        self.device = device
        self.mapper = mapper
        self.template_matcher = template_matcher
        self.ocr_engine = ocr_engine
        self.artifact_dir = artifact_dir
        self.template_root = template_root
        self.logger = logger
        self.log_sink = log_sink
        self.cancel_event = cancel_event if cancel_event is not None else threading.Event()
        self.capture_attempts = capture_attempts
        self.ocr_attempts = ocr_attempts
        self.retry_base_delay = retry_base_delay
        self.retry_max_delay = retry_max_delay
        self.run_id = run_id
        self.instance_id = instance_id
        # 跨实例信号目录：两个实例共享同一份配置的 artifact_dir，信号文件按实例 id 分区。
        self.signals_dir = signals_dir
        # 实时视觉监视：只在桌面端打开观看窗口时真正写盘（见 runtime/live_view.py）。
        self.live_view = live_view
        self._last_frame: DeviceFrame | None = None
        self._state_lock = threading.RLock()
        # YOLO is loaded only by detector actions, scoped to this task context.
        self._detectors: dict[Path, Any] = {}
        self._detector_lock = threading.RLock()

    def detect_objects(self, model: str, *, frame: DeviceFrame | None = None, **options: Any) -> Any:
        from ..vision.yolo import YoloDetector, resolve_model

        self.check_cancelled()
        path = resolve_model(self.template_root, model)
        with self._detector_lock:
            detector = self._detectors.get(path)
            if detector is None:
                if len(self._detectors) >= 2:
                    # Bounded task-local cache; in-flight calls retain their own reference.
                    self._detectors.pop(next(iter(self._detectors)))
                detector = YoloDetector(path)
                self._detectors[path] = detector
        result = detector.detect(frame if frame is not None else self.capture(), self.mapper, **options)
        self.check_cancelled()
        return result

    @property
    def last_frame(self) -> DeviceFrame | None:
        with self._state_lock:
            return self._last_frame

    def capture(self) -> DeviceFrame:
        self.check_cancelled()
        frame = retry_call(
            lambda: frame_from_backend(self.device.capture()),
            attempts=self.capture_attempts,
            base_delay_seconds=self.retry_base_delay,
            max_delay_seconds=self.retry_max_delay,
            retry_if=lambda error: isinstance(error, DeviceError),
            jitter=True,
        )
        with self._state_lock:
            self._last_frame = frame
        # 预览帧就挂在这一次抓取上：不额外开采集连接，也不额外增加设备往返。
        live_view = self.live_view
        if live_view is not None:
            try:
                live_view.maybe_write(frame)
            except Exception:
                # 观看通道的任何问题都不允许影响正在跑的工作流。
                self.live_view = None
        return frame

    def find_template(
        self,
        template: Path | str,
        *,
        roi: Sequence[int] | None = None,
        threshold: float = 0.85,
        max_results: int = 20,
        scale_search: bool = False,
    ) -> list[TemplateMatch]:
        self.check_cancelled()
        frame = self.last_frame or self.capture()
        reference_roi = None
        if roi is not None:
            values = tuple(int(value) for value in roi)
            if len(values) != 4:
                raise ValueError("ROI must contain x, y, width, height")
            reference_roi = values
        template_path = Path(template)
        if self.template_root is not None:
            if template_path.is_absolute():
                template_path = template_path.resolve()
            else:
                template_path = (self.template_root / template_path).resolve()
            try:
                template_path.relative_to(self.template_root.resolve())
            except ValueError as exc:
                raise ValueError("template path must stay below the project root") from exc
        return self.template_matcher.find(frame, template_path, roi=reference_roi, threshold=threshold, max_results=max_results, scale_search=scale_search)

    def ocr(self, *, roi: Sequence[int] | None = None) -> list[OcrResult]:
        """Recognize text from a fresh device frame.

        OCR is used by polling actions such as ``vision.wait_any_text``.  A
        cached frame would make those actions keep inspecting the screen from
        before the preceding tap/key action, so every OCR request must capture
        the current device state first.
        """
        return self._ocr_frame(self.capture(), roi=roi)

    def ocr_current(self, *, roi: Sequence[int] | None = None) -> list[OcrResult]:
        """Recognize text on the latest capture without capturing again.

        Multi-state detection uses this method only after all template candidates
        miss, so template matching and the OCR fallback describe one screen.
        """

        self.check_cancelled()
        frame = self.last_frame
        if frame is None:
            frame = self.capture()
        return self._ocr_frame(frame, roi=roi)

    def _ocr_frame(self, frame: DeviceFrame, *, roi: Sequence[int] | None = None) -> list[OcrResult]:
        self.check_cancelled()
        if self.ocr_engine is None:
            raise RuntimeError("OCR is disabled or unavailable")
        actual_roi = None
        if roi is not None:
            actual_roi = self.mapper.rect(Rect(*tuple(int(value) for value in roi))).as_tuple()
        cropped = crop_frame(frame, actual_roi)
        engine = self.ocr_engine
        assert engine is not None
        results = retry_call(
            lambda: engine.recognize(cropped),
            attempts=self.ocr_attempts,
            base_delay_seconds=self.retry_base_delay,
            max_delay_seconds=self.retry_max_delay,
            jitter=True,
        )
        if actual_roi is None:
            return results
        return [result.translated(actual_roi[0], actual_roi[1]) for result in results]

    def tap(self, x: int, y: int, *, hold_ms: int = 0) -> None:
        self.check_cancelled()
        actual_x, actual_y = self.mapper.point(x, y)
        self.device.tap(actual_x, actual_y, hold_ms=hold_ms)

    def swipe(self, x1: int, y1: int, x2: int, y2: int, *, duration_ms: int = 300) -> None:
        self.check_cancelled()
        start = self.mapper.point(x1, y1)
        end = self.mapper.point(x2, y2)
        self.device.swipe(*start, *end, duration_ms=duration_ms)

    def key(self, keycode: str) -> None:
        self.check_cancelled()
        self.device.key(keycode)

    def type_text(self, text: str) -> None:
        self.check_cancelled()
        self.device.type_text(text)

    def check_cancelled(self) -> None:
        if self.cancel_event.is_set():
            raise CancelledError("task cancellation requested")

    def log(self, message: str, **fields: Any) -> None:
        self.logger.emit("task.log", message=message, **fields)
        if self.log_sink:
            self.log_sink(message, fields)

    def save_frame(self, frame: DeviceFrame, name: str) -> Path:
        safe_name = Path(name)
        if safe_name.is_absolute() or ".." in safe_name.parts:
            raise ValueError("artifact name must stay below the artifact directory")
        destination = self.artifact_dir / safe_name
        write_frame(destination, frame)
        return destination
