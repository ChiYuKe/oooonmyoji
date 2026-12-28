import json
from pathlib import Path

import pytest

from src.oooonmyoji.config import load_config
from src.oooonmyoji.exceptions import ConfigError
from .script_fixtures import _write_config


def test_existing_devices_load_without_legacy_files(tmp_path: Path) -> None:
    path = _write_config(tmp_path)
    raw = json.loads(path.read_text(encoding="utf-8"))
    raw.update(workflow_dir="missing", action_dir="missing", tasks=[{"workflow": "missing"}])
    path.write_text(json.dumps(raw), encoding="utf-8")
    config = load_config(path)
    assert config.instance("fake").backend == "adb"
    assert not {"workflow_dir", "action_dir", "tasks"}.intersection(config.raw)
    with pytest.raises(StopIteration):
        config.instance("missing")
    assert not (tmp_path / "workflows").exists()


def test_desktop_runtime_selection_overrides_ocr_device(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    config_path = _write_config(tmp_path)
    monkeypatch.setenv("ONMYOJI_OCR_USE_GPU", "1")
    assert load_config(config_path).ocr.use_gpu is True
    monkeypatch.setenv("ONMYOJI_OCR_USE_GPU", "0")
    assert load_config(config_path).ocr.use_gpu is False
    monkeypatch.setenv("ONMYOJI_OCR_USE_GPU", "invalid")
    with pytest.raises(ConfigError, match="ONMYOJI_OCR_USE_GPU"):
        load_config(config_path)


def test_config_rejects_missing_explicit_mumu_path(tmp_path: Path) -> None:
    config_path = _write_config(tmp_path)
    raw = json.loads(config_path.read_text(encoding="utf-8"))
    raw["mumu_path"] = str(tmp_path / "missing-mumu")
    config_path.write_text(json.dumps(raw), encoding="utf-8")
    with pytest.raises(ConfigError, match="mumu_path does not exist"):
        load_config(config_path)


def test_schema_version_one_is_rejected(tmp_path: Path) -> None:
    config_path = _write_config(tmp_path)
    raw = json.loads(config_path.read_text(encoding="utf-8"))
    raw["schema_version"] = 1
    config_path.write_text(json.dumps(raw), encoding="utf-8")
    with pytest.raises(ConfigError, match="schema_version 1"):
        load_config(config_path)
