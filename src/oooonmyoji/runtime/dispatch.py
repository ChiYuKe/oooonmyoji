"""Per-instance dispatch shared by the scheduler and device workers."""

from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True)
class InstanceParallelRun:
    """One task scheduled on a configured runtime instance."""

    instance: str
    workflow: str
    inputs: dict[str, Any] = field(default_factory=dict)
    attempts: int = 1
    delay_seconds: float = 0.0
