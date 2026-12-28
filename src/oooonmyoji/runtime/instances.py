"""Share discovery state and overrides with AutoFlow."""

import sys

from autoflow.runtime import instances as _instances
from autoflow.runtime.instances import (
    discover_runtime_instances,
    ensure_runtime_instance,
    expand_runtime_instances,
    merge_mumu_players,
)

__all__ = ["discover_runtime_instances", "ensure_runtime_instance", "expand_runtime_instances", "merge_mumu_players"]
sys.modules[__name__] = _instances
