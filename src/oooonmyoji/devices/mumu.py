"""Compatibility exports for existing projects; implementation lives in AutoFlow."""

from autoflow.devices.mumu import (
    Frame,
    CaptureTiming,
    MumuDevice,
    MumuDeviceError,
    MumuPlayerInfo,
    discover_mumu_path,
    discover_running_mumu_players,
    find_mumu_manager,
    find_renderer_dll,
    parse_mumu_manager_info,
    write_bgra_png,
)

__all__ = [
    "Frame",
    "CaptureTiming",
    "MumuDevice",
    "MumuDeviceError",
    "MumuPlayerInfo",
    "discover_mumu_path",
    "discover_running_mumu_players",
    "find_mumu_manager",
    "find_renderer_dll",
    "parse_mumu_manager_info",
    "write_bgra_png",
]
