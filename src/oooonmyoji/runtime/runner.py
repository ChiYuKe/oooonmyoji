"""Run one task on a locked device and publish its events."""

from __future__ import annotations

from contextlib import contextmanager
from collections.abc import Callable, Iterator
import itertools
import json
import queue
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, TypeVar

from ..config.model import AppConfig, InstanceConfig
from ..devices.coordinates import CoordinateMapper
from ..devices.factory import connect_at_task_boundary
from ..devices.lock import InstanceLock
from ..exceptions import CancelledError, OcrError
from ..naming import safe_name
from ..vision.image import make_thumbnail_base64
from ..vision.ocr import OcrEngine
from ..vision.template import TemplateMatcher
from .session import DeviceSession
from .scripts import ScriptJob, execute_script
from .artifact_paths import run_artifact_dir
from .debug import DebugStepRecorder, is_screen_step
from .live_view import sink_from_environment
from .logging import EventLogger
from .records import AtomicJsonStore, ExecutionRecord, RunRecord, RunStatus

RUN_RECORD_CHECKPOINT_STEPS = 25


class RemoteOcrEngine:
    """Proxy used by an instance process to the supervisor's shared OCR pool."""

    def __init__(self, request_queue: Any, response_queue: Any, instance_id: str, *, cancel_event: Any | None = None) -> None:
        self.request_queue = request_queue
        self.response_queue = response_queue
        self.instance_id = instance_id
        self.cancel_event = cancel_event

    def recognize(self, image: object) -> list[Any]:
        self._check_cancelled()
        request_id = uuid.uuid4().hex
        self.request_queue.put({"type": "ocr_request", "id": request_id, "instance_id": self.instance_id, "image": image})
        while True:
            self._check_cancelled()
            try:
                response = self.response_queue.get(timeout=0.1)
            except queue.Empty:
                continue
            if response.get("id") != request_id:
                continue
            if response.get("error"):
                raise OcrError(str(response["error"]))
            return response.get("results", [])

    def _check_cancelled(self) -> None:
        if self.cancel_event is not None and self.cancel_event.is_set():
            raise CancelledError("task cancellation requested during OCR")

    def close(self) -> None:
        return None


class RunEventWriter:
    """Truncate-once JSONL stream for per-step run events and optional images.

    The first write opens the file in "w" mode so each run starts with a clean
    stream; later lines are appended. Consumers (e.g. the VS Code extension)
    tail this file and watch for the run_started marker.
    """

    def __init__(self, path: Path | str) -> None:
        self.path = Path(path)
        self._started = False
        self._lock = threading.Lock()

    def write(self, payload: dict[str, Any]) -> None:
        line = json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n"
        with self._lock:
            if not self._started:
                self.path.parent.mkdir(parents=True, exist_ok=True)
            mode = "w" if not self._started else "a"
            with self.path.open(mode, encoding="utf-8", newline="\n") as stream:
                stream.write(line)
            self._started = True


def _step_event_payload(run_id: str, context: Any, event: dict[str, Any], *, save_screenshots: bool = False) -> dict[str, Any]:
    """构造单步运行事件，按需附带截图数据。"""

    payload: dict[str, Any] = {
        "type": "step",
        "run_id": run_id,
        "step_id": str(event.get("step_id")) if event.get("step_id") is not None else None,
        "step": dict(event),
        "ts": time.time(),
    }
    if save_screenshots and context is not None and context.last_frame is not None and is_screen_step(event):
        try:
            saved = context.save_frame(context.last_frame, f"step-{safe_name(payload['step_id'] or 'unknown')}.png")
            payload["screenshot"] = str(saved)
        except Exception as artifact_error:
            payload["screenshot_error"] = str(artifact_error)
        try:
            thumbnail = make_thumbnail_base64(context.last_frame)
            if thumbnail:
                payload["thumbnail"] = thumbnail
        except Exception:
            pass
    return payload


_Session = TypeVar("_Session", bound=DeviceSession)


class DeviceRun:
    """Resources owned by exactly one invocation, including its terminal event."""

    def __init__(
        self,
        config: AppConfig,
        logger: EventLogger,
        record: ExecutionRecord,
        instance: InstanceConfig,
        *,
        ocr_engine: OcrEngine | None,
        cancel_event: Any | None,
        event_queue: Any | None,
        events_file: Path | str | None,
    ) -> None:
        self.config, self.logger, self.record = config, logger, record
        self.instance, self.ocr_engine = instance, ocr_engine
        self.cancel_event, self.event_queue = cancel_event, event_queue
        self.run_id = record.run_id
        self.output_dir = run_artifact_dir(config.artifact_dir, instance.id, self.run_id)
        self.writer = RunEventWriter(events_file or config.artifact_dir / "runs" / f"events-{self.run_id}.jsonl")
        record.details["events_file"] = str(self.writer.path)
        self.store = AtomicJsonStore(config.artifact_dir / "runs" / f"{self.run_id}.json")
        self.lock = InstanceLock(config.artifact_dir / "locks", instance.id)
        self.record_lock = threading.RLock()
        self.pending_steps = 0
        self.sequence = itertools.count(1)
        self.device: Any = None
        self.session: DeviceSession | None = None
        self.live_view: Any = None
        self.debug: DebugStepRecorder | None = None

    def emit(self, kind: str, **fields: Any) -> None:
        if self.event_queue is not None:
            self.event_queue.put({"type": kind, "run_id": self.run_id, **fields})

    def event(self, kind: str, **fields: Any) -> None:
        self.writer.write({
            "type": kind, "run_id": self.run_id, "instance_id": self.instance.id,
            "ts": time.time(), **self.record.identity(), **fields,
        })

    def status(self, status: RunStatus, **fields: Any) -> None:
        self.record.status = status
        self.store.write(self.record.to_dict())
        self.emit("status", status=status.value, **fields)

    def check_cancelled(self) -> None:
        if self.cancel_event is not None and self.cancel_event.is_set():
            raise CancelledError("task cancellation requested")

    def start(self) -> None:
        self.status(RunStatus.QUEUED)
        self.check_cancelled()
        self.lock.acquire()
        self.record.started_at = datetime.now(timezone.utc).isoformat()
        self.status(RunStatus.RUNNING)

    @contextmanager
    def lifecycle(self) -> Iterator[None]:
        record = self.record
        started = time.perf_counter()
        try:
            yield
        except CancelledError as exc:
            record.status = RunStatus.CANCELLED
            record.error, record.error_category = str(exc), "cancelled"
        except Exception as exc:
            record.status = RunStatus.FAILED
            record.error = str(exc)
            record.error_category = getattr(getattr(exc, "category", None), "value", "internal")
            self.logger.emit("run.failed", level=40, run_id=self.run_id, instance_id=self.instance.id,
                             error=record.error, error_category=record.error_category, **record.identity())
        except BaseException:
            record.status = RunStatus.INTERRUPTED
            raise
        finally:
            self.close_device()
            self.lock.release()
            record.finished_at = datetime.now(timezone.utc).isoformat()
            record.duration_ms = round((time.perf_counter() - started) * 1000, 3)
            if record.status in {RunStatus.FAILED, RunStatus.CANCELLED, RunStatus.INTERRUPTED}:
                self.save_failure()
            snapshot = record.to_dict()
            self.store.write(snapshot)
            self.logger.emit("run.finished", run_id=self.run_id, instance_id=self.instance.id,
                             status=record.status.value, duration_ms=record.duration_ms, **record.identity())
            self.event("run_finished", status=record.status.value, error=record.error,
                       error_category=record.error_category, **record.failure_fields())
            self.emit("result", status=record.status.value, record=snapshot)

    def close_device(self) -> None:
        if self.device is None:
            return
        try:
            self.device.close()
        except Exception as exc:
            self.record.details["device_close_error"] = str(exc)
        finally:
            self.device = None

    def save_failure(self) -> None:
        if self.session is not None and self.session.last_frame is not None:
            try:
                self.record.artifacts.append(str(self.session.save_frame(self.session.last_frame, "failure-last-frame.png")))
            except Exception as exc:
                self.record.details["artifact_error"] = str(exc)
        path = self.output_dir / "failure.json"
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            self.record.artifacts.append(str(path))
            path.write_text(json.dumps(self.record.to_dict(), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        except OSError as exc:
            if str(path) in self.record.artifacts:
                self.record.artifacts.remove(str(path))
            self.record.details["artifact_error"] = str(exc)

    def connect(self, resolution: tuple[int, int], factory: Callable[..., _Session], **options: Any) -> _Session:
        self.check_cancelled()
        self.close_device()
        retry = self.config.retry
        self.device, used_adb = connect_at_task_boundary(
            self.config, self.instance, attempts=retry.connection_attempts,
            base_delay_seconds=retry.base_delay_seconds, max_delay_seconds=retry.max_delay_seconds,
        )
        self.logger.emit("run.device_connected", run_id=self.run_id, instance_id=self.instance.id,
                         backend="adb" if used_adb else "mumu")
        mapper = CoordinateMapper(*resolution, self.device.width, self.device.height)
        self.live_view = sink_from_environment(
            instance_id=self.instance.id, reference_width=mapper.reference_width,
            reference_height=mapper.reference_height, default_directory=self.config.artifact_dir / "live",
        )
        session = factory(
            device=self.device, mapper=mapper, template_matcher=TemplateMatcher(mapper),
            ocr_engine=self.ocr_engine, artifact_dir=self.output_dir, template_root=self.config.root_dir,
            logger=self.logger, cancel_event=self.cancel_event, capture_attempts=retry.capture_attempts,
            ocr_attempts=retry.ocr_attempts, retry_base_delay=retry.base_delay_seconds,
            retry_max_delay=retry.max_delay_seconds, run_id=self.run_id, instance_id=self.instance.id,
            live_view=self.live_view, signals_dir=self.config.artifact_dir / "signals", **options,
        )
        self.session = session
        if self.config.debug.enabled:
            self.debug = DebugStepRecorder(session, annotate=self.config.debug.annotate_screenshots, sequence=self.sequence)
        return session

    def start_step(self, event: dict[str, Any]) -> None:
        if self.live_view is not None:
            self.live_view.record_step(event)
        self.write_step(event)

    def write_step(self, event: dict[str, Any]) -> None:
        payload = _step_event_payload(self.run_id, self.session, event, save_screenshots=self.config.save_screenshots)
        if event.get("debug_screenshot"):
            payload["screenshot"] = payload["debug_screenshot"] = event["debug_screenshot"]
        self.writer.write(payload)

    def finish_step(self, event: dict[str, Any]) -> None:
        with self.record_lock:
            session = self.session
            assert session is not None
            step = dict(event)
            if self.live_view is not None:
                self.live_view.record_step(step, session.last_frame, force=True)
            if self.debug is not None:
                try:
                    path = self.debug.record(step)
                    if path is not None:
                        step["debug_screenshot"] = str(path)
                except Exception as exc:
                    step["debug_screenshot_error"] = str(exc)
                    self.logger.emit("debug.screenshot_failed", level=30, run_id=self.run_id,
                                     step_id=step.get("step_id"), error=str(exc))
            self.record.current_step = str(step["step_id"]) if step.get("step_id") is not None else None
            self.record.append_step(step)
            if session.last_frame is not None and self.config.save_screenshots:
                try:
                    self.record.details["last_frame"] = str(session.save_frame(session.last_frame, "last-frame.png"))
                except Exception as exc:
                    self.record.details["last_frame_error"] = str(exc)
            self.write_step(step)
            self.emit("step", step=step)
            self.pending_steps += 1
            if self.pending_steps >= RUN_RECORD_CHECKPOINT_STEPS:
                self.store.write(self.record.to_dict())
                self.pending_steps = 0


class TaskRunner:
    """Execute a validated Python snapshot without resolving configuration jobs."""

    def __init__(self, config: AppConfig, *, logger: EventLogger | None = None) -> None:
        self.config = config
        self.logger = logger or EventLogger(config.log_dir)

    def execute(
        self,
        job: ScriptJob,
        instance: InstanceConfig,
        *,
        run_id: str | None = None,
        ocr_engine: OcrEngine | None = None,
        cancel_event: Any | None = None,
        event_queue: Any | None = None,
        events_file: Path | str | None = None,
    ) -> RunRecord:
        if not isinstance(job, ScriptJob):
            raise TypeError("expected a ScriptJob snapshot")
        record = RunRecord(
            run_id=run_id or uuid.uuid4().hex, job_id=job.id, instance_id=instance.id,
            status=RunStatus.QUEUED, script=job.script.path.name, source_hash=job.script.file_hash,
        )
        record.details["module_hashes"] = {module.name: module.digest for module in job.script.modules}
        run = DeviceRun(self.config, self.logger, record, instance, ocr_engine=ocr_engine,
                        cancel_event=cancel_event, event_queue=event_queue, events_file=events_file)

        def log(message: str, fields: dict[str, Any]) -> None:
            run.event("script_log", message=message, fields=fields)

        with run.lifecycle():
            run.start()
            if job.instance != instance.id or not 0 <= job.index < job.count:
                raise ValueError("脚本实例或编号无效")
            job.script.inputs(job.inputs)
            run.event("run_started", status=record.status.value)
            context = run.connect(job.script.resolution, DeviceSession, log_sink=log)
            result = execute_script(job.script, job, context, run.finish_step, run.start_step)
            record.status, record.output = result.status, result.output
            record.error, record.error_category = result.error, result.error_category
            if result.status == RunStatus.FAILED:
                record.error_location = result.error_location
                failure = next((step for step in reversed(record.step_history)
                                if step.get("status") == "failed" and step.get("source") == result.error_location), None)
                if failure:
                    record.failed_step = failure.get("breadcrumb") or failure.get("step_id")
        return record


def run_job(config: AppConfig, job: ScriptJob, *, ocr_engine: OcrEngine | None = None) -> RunRecord:
    return TaskRunner(config).execute(job, config.instance(job.instance), ocr_engine=ocr_engine)


__all__ = ["RemoteOcrEngine", "RunEventWriter", "TaskRunner", "run_job"]
