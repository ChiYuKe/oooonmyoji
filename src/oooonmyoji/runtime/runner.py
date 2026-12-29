"""Host session and desktop services for the portable runner."""

from typing import Any

from autoflow.config.model import AppConfig
from autoflow.runtime import runner as core
from autoflow.runtime.records import RunRecord
from autoflow.runtime.scripts import ScriptJob
from autoflow.vision.ocr import OcrEngine

from ..vision.image import make_thumbnail_base64
from .artifact_paths import run_artifact_dir
from .live_view import sink_from_environment
from .logging import EventLogger
from .session import DeviceSession


def _step_event_payload(run_id: str, context: Any, event: dict[str, Any], *, save_screenshots: bool = False) -> dict[str, Any]:
    return core._step_event_payload(run_id, context, event, save_screenshots=save_screenshots,
                                    thumbnail_factory=make_thumbnail_base64)


class DeviceRun(core.DeviceRun):
    artifact_path = staticmethod(run_artifact_dir)
    live_view_factory = staticmethod(sink_from_environment)
    thumbnail_factory = staticmethod(make_thumbnail_base64)


class TaskRunner(core.TaskRunner):
    run_factory = DeviceRun
    session_factory = DeviceSession
    logger_factory = EventLogger


def run_job(config: AppConfig, job: ScriptJob, *, ocr_engine: OcrEngine | None = None) -> RunRecord:
    return TaskRunner(config).execute(job, config.instance(job.instance), ocr_engine=ocr_engine)


__all__ = ["TaskRunner", "run_job"]
