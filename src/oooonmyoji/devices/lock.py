"""Compatibility exports for existing projects; implementation lives in AutoFlow."""

from autoflow.devices.lock import (
    InstanceLock,
    InstanceLockError,
)

__all__ = [
    "InstanceLock",
    "InstanceLockError",
]
