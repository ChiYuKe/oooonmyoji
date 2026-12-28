"""Host worker entry point."""

from __future__ import annotations

from typing import Any, Callable

from autoflow.runtime.worker import (
    _Worker as _Worker,
    _activate_run_cancel as _activate_run_cancel,
    _apply_cancel_request as _apply_cancel_request,
    serve_worker,
)
from autoflow.runtime.worker_entry import worker_main

from ..config.model import AppConfig, InstanceConfig
from .records import ExecutionRecord
from .runner import RemoteOcrEngine, TaskRunner


def _instance_worker(
    config: AppConfig,
    instance: InstanceConfig,
    command_queue: Any,
    control_queue: Any,
    event_queue: Any,
    response_queue: Any,
) -> None:
    worker_main(config, instance, command_queue, control_queue, event_queue, response_queue,
                runner_factory=TaskRunner)


def _serve_worker(
    execute: Callable[..., ExecutionRecord],
    instance: InstanceConfig,
    command_queue: Any,
    control_queue: Any,
    event_queue: Any,
    response_queue: Any,
) -> None:
    serve_worker(execute, instance, command_queue, control_queue, event_queue, response_queue, ocr_factory=RemoteOcrEngine)
