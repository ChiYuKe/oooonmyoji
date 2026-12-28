"""Game-specific services for the shared multi-instance supervisor."""

from __future__ import annotations

from typing import Any

from autoflow.runtime.supervisor import Supervisor as CoreSupervisor

from ..config.model import AppConfig
from .artifact_cleanup import cleanup_artifacts
from .logging import EventLogger
from .reward_stats import RewardStatsProcessor
from .worker import _Worker as _Worker, _instance_worker
from .worker_lifecycle import WorkerLifecycle
from .worker import _activate_run_cancel as _activate_run_cancel
from .worker import _apply_cancel_request as _apply_cancel_request


class Supervisor(CoreSupervisor):
    logger_factory = EventLogger
    lifecycle_factory = WorkerLifecycle
    worker_target = staticmethod(_instance_worker)
    artifact_cleaner = staticmethod(cleanup_artifacts)

    def __init__(self, config: AppConfig) -> None:
        super().__init__(config)
        self._reward_stats: RewardStatsProcessor | None = None

    def _handle_extension(self, event: dict[str, Any]) -> None:
        if event.get("type") == "reward_stats_request":
            if self._reward_stats is None:
                self._reward_stats = RewardStatsProcessor(
                    self.config.artifact_dir,
                    self._recognize_reward_image,
                    logger=self.logger,
                    material_catalog=self.config.root_dir / "assets" / "templates" / "rewards" / "catalog.json",
                )
            if not self._reward_stats.submit(event):
                self.logger.emit(
                    "reward_stats.dropped",
                    run_id=event.get("run_id"),
                    screenshot=event.get("screenshot"),
                )

    def _recognize_reward_image(self, image: object) -> list[Any]:
        """同步识别（奖励统计复用）；池的创建与关闭在 OcrDispatcher 内。"""

        return self._ocr.recognize(image)

    def _close_extensions(self) -> None:
        if self._reward_stats is not None:
            drained = self._reward_stats.close(wait_seconds=15.0)
            if not drained:
                self._stopping = True
                if self.ocr_pool is not None:
                    self.ocr_pool.close(force=True)
                    self.ocr_pool = None
                self._reward_stats.close(wait_seconds=2.0)
            self._reward_stats = None


__all__ = ["Supervisor"]
