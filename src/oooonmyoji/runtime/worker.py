"""Host worker entry point."""

from __future__ import annotations

from typing import Any

from autoflow.config.model import AppConfig, InstanceConfig
from autoflow.runtime.worker_entry import worker_main

from .runner import TaskRunner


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
