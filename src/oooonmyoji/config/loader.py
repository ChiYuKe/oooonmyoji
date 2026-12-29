"""Project compatibility for retired fields and the desktop GPU override."""

import os
from pathlib import Path
from typing import Any

from autoflow.config.loader import APP_CONFIG_SCHEMA, read_config_json, parse_config as parse_portable
from autoflow.exceptions import ConfigError
from autoflow.config.model import AppConfig


def _environment_bool(name: str) -> bool | None:
    value = os.environ.get(name)
    if value is None or not value.strip():
        return None
    normalized = value.strip().lower()
    if normalized in {"1", "true", "yes", "on"}:
        return True
    if normalized in {"0", "false", "no", "off"}:
        return False
    raise ConfigError(f"{name} must be a boolean environment value")


def load_config(path: Path | str, *, devices_only: bool = False) -> AppConfig:
    config_path = Path(path).resolve()
    return parse_config(read_config_json(config_path), config_path, devices_only=devices_only)


def parse_config(raw_value: Any, config_path: Path, *, devices_only: bool = False) -> AppConfig:
    if isinstance(raw_value, dict):
        raw_value = {k: v for k, v in raw_value.items() if k not in {"workflow_dir", "action_dir", "tasks"}}
    return parse_portable(raw_value, config_path, devices_only=devices_only, ocr_gpu_override=_environment_bool("ONMYOJI_OCR_USE_GPU"))


__all__ = ["APP_CONFIG_SCHEMA", "load_config", "parse_config"]
