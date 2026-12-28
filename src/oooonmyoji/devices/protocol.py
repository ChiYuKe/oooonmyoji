"""Compatibility imports for existing scripts and desktop workers."""

from autoflow.devices.protocol import (
    DeviceBackend,
    DeviceFrame,
    frame_from_backend,
)

__all__ = [
    "DeviceBackend",
    "DeviceFrame",
    "frame_from_backend",
]
