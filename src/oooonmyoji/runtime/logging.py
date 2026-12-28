"""Preserve the historical logger name."""

from pathlib import Path

from autoflow.runtime.logging import EventLogger as BaseLogger


class EventLogger(BaseLogger):
    def __init__(self, log_dir: Path | str, *, retention_days: int = 14, name: str = "oooonmyoji") -> None:
        super().__init__(log_dir, retention_days=retention_days, name=name)
