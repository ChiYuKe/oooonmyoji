"""Keep legacy callers and backend overrides on the same module."""

import sys

from autoflow.devices import factory as _factory
from autoflow.devices.factory import (
    connect_at_task_boundary,
    create_backend,
    resolve_adb_path,
)

__all__ = ["connect_at_task_boundary", "create_backend", "resolve_adb_path"]
sys.modules[__name__] = _factory
