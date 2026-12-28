"""Reserve additional host service directories."""

from pathlib import Path

from autoflow.runtime.artifact_paths import instance_artifact_dir as _instance_dir


def instance_artifact_dir(root: Path, instance_id: str) -> Path:
    return _instance_dir(root, instance_id, reserved=frozenset({"reward-stats", "mcp-runs"}))


def run_artifact_dir(root: Path, instance_id: str, run_id: str) -> Path:
    return instance_artifact_dir(root, instance_id) / run_id
