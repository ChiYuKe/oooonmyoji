"""Graph adapter. This module is excluded from Python script distributions."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ..config.model import AppConfig, InstanceConfig, JobConfig
from ..runtime.context import TaskContextImpl
from ..runtime.logging import EventLogger
from ..runtime.records import ExecutionRecord, RunStatus
from ..runtime.runner import DeviceRun
from ..runtime.worker import _serve_worker
from ..vision.ocr import OcrEngine
from .task import WorkflowRuntime, _failed_node_event, _nested_branch_recovery_events


@dataclass
class WorkflowRecord(ExecutionRecord):
    plugin_id: str | None = None
    workflow_id: str | None = None
    workflow_version: str | None = None
    workflow_file_hash: str | None = None
    failed_node_id: str | None = None
    failed_node_breadcrumb: str | None = None

    def identity(self) -> dict[str, Any]:
        return {"workflow_id": self.workflow_id}


class WorkflowRunner:
    def __init__(self, config: AppConfig) -> None:
        self.config = config
        self.logger = EventLogger(config.log_dir)
        self.runtime = WorkflowRuntime(config)

    def execute(
        self, job: JobConfig, instance: InstanceConfig, *, run_id: str | None = None,
        ocr_engine: OcrEngine | None = None, cancel_event: Any | None = None,
        event_queue: Any | None = None, events_file: Path | str | None = None,
    ) -> WorkflowRecord:
        record = WorkflowRecord(
            run_id=run_id or uuid.uuid4().hex, job_id=job.id, instance_id=instance.id, status=RunStatus.QUEUED,
        )
        run = DeviceRun(self.config, self.logger, record, instance, ocr_engine=ocr_engine,
                        cancel_event=cancel_event, event_queue=event_queue, events_file=events_file)

        def submit_reward(event: dict[str, Any]) -> None:
            if event_queue is not None:
                event_queue.put({**event, "events_file": str(run.writer.path)})

        def on_step(event: dict[str, Any]) -> None:
            with run.record_lock:
                for recovery in _nested_branch_recovery_events(record.step_history, event):
                    run.finish_step(recovery)
                run.finish_step(event)

        with run.lifecycle():
            run.start()
            spec, inputs = self.runtime.prepare(job)
            record.workflow_id = spec.workflow_id
            record.workflow_version = spec.version
            record.workflow_file_hash = spec.file_hash
            run.store.write(record.to_dict())
            run.event("run_started", status=record.status.value)
            attempts = self.config.retry.task_attempts if job.retry_enabled and spec.retry_safe else 1
            for attempt in range(attempts):
                if attempt:
                    run.status(RunStatus.RETRYING, attempt=attempt + 1)
                context = run.connect(spec.resolution, TaskContextImpl,
                                      reward_stats_submitter=submit_reward if event_queue is not None else None)
                result = self.runtime.execute(spec, inputs, context, on_step, run.start_step)
                if result.requires_worker_restart:
                    record.details["worker_restart_required"] = True
                if record.failed_node_breadcrumb is None:
                    step = _failed_node_event(record.step_history)
                    if step is not None:
                        record.failed_node_id = str(step["step_id"]) if step.get("step_id") is not None else None
                        breadcrumb = step.get("error_breadcrumb") or step.get("breadcrumb")
                        record.failed_node_breadcrumb = str(breadcrumb) if breadcrumb else None
                if result.current_step not in {None, "$success", "$failure", "$cancelled"}:
                    record.current_step = result.current_step
                record.status = RunStatus(result.status.value)
                record.details["workflow_output"] = result.output
                record.error, record.error_category = result.error, result.error_category
                if result.requires_worker_restart or record.status != RunStatus.FAILED:
                    break
        return record


def workflow_worker(config: AppConfig, instance: InstanceConfig, *queues: Any) -> None:
    _serve_worker(WorkflowRunner(config).execute, instance, *queues)
