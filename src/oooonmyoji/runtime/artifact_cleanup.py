"""Desktop and legacy cleanup on top of portable run retention."""

import time
from pathlib import Path

from autoflow.runtime.artifact_cleanup import (
    KEEP_LATEST_RUNS as KEEP_LATEST_RUNS,
    _linked,
    _remove_directory,
    _remove_file,
    cleanup_artifacts as prune_runs,
)
from .artifact_paths import run_artifact_dir

DISPOSABLE_SMOKE_DIRS = {
    "hero-panels",
    "icon-resources",
    "lineup-diagnosis",
    "lineup-probe",
    "lineup-search-smoke",
    "soul-extension",
    "soul-popout",
    "soul-ui",
    "tool-menus",
}


def cleanup_artifacts(artifact_dir: Path, *, now: float | None = None) -> dict[str, int]:
    counts = prune_runs(artifact_dir, output_path=run_artifact_dir, legacy_flat=True)
    if _linked(artifact_dir) or not artifact_dir.is_dir():
        return counts
    root = artifact_dir.resolve()
    now = time.time() if now is None else now
    runs_dir = root / 'runs'
    if runs_dir.is_dir() and not _linked(runs_dir):
        for input_path in runs_dir.glob("desktop-inputs-*.json"):
            try:
                if input_path.stat().st_mtime < now - 24 * 60 * 60:
                    counts["temporary_inputs"] += int(_remove_file(input_path, runs_dir))
            except OSError:
                continue

        for snapshot in root.glob('workflow-*-failed'):
            if not (runs_dir / f'{snapshot.name}.json').exists() and snapshot.is_dir() and not _linked(snapshot):
                if not any(snapshot.iterdir()) or (snapshot / 'failure.json').is_file():
                    counts['failure_dirs'] += int(_remove_directory(snapshot, root))
    for image in root.glob('*_recheck.png'):
        if image.is_file():
            counts['scratch_images'] += int(_remove_file(image, root))

    # These folders are produced by UI smoke scripts and are cleared during each sweep.
    for name in DISPOSABLE_SMOKE_DIRS:
        smoke_dir = root / name
        if not smoke_dir.is_dir() or smoke_dir.is_symlink():
            continue
        try:
            counts["smoke_dirs"] += int(_remove_directory(smoke_dir, root))
        except OSError:
            continue

    return counts
