"""Host process naming, entry point and artifact layout."""

from autoflow.runtime.worker_lifecycle import WorkerLifecycle as CoreLifecycle

from .artifact_paths import run_artifact_dir
from .worker import _instance_worker


class WorkerLifecycle(CoreLifecycle):
    process_prefix = 'oooonmyoji-instance'
    artifact_path = staticmethod(run_artifact_dir)
    default_target = staticmethod(_instance_worker)


__all__ = ['WorkerLifecycle']