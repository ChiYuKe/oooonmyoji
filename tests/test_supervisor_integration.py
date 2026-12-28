import json
import os
from pathlib import Path

import pytest

from src.oooonmyoji.config import load_config
from src.oooonmyoji.runtime.scripts import read_script
from src.oooonmyoji.runtime.supervisor import Supervisor


@pytest.mark.skipif(
    os.environ.get("OOOONMYOJI_RUN_REAL_DEVICES") != "1",
    reason="set OOOONMYOJI_RUN_REAL_DEVICES=1 to run against two local MuMu ADB devices",
)
def test_supervisor_runs_two_real_adb_instances(tmp_path: Path) -> None:
    (tmp_path / "config").mkdir()
    config_path = tmp_path / "config" / "config.json"
    config_path.write_text(json.dumps({
        "schema_version": 2,
        "timezone": "Asia/Shanghai",
        "instances": [
            {"id": "real-0", "backend": "adb", "adb_serial": "127.0.0.1:16384"},
            {"id": "real-1", "backend": "adb", "adb_serial": "emulator-5554"},
        ],
        "ocr": {"enabled": False},
    }), encoding="utf-8")
    config = load_config(config_path)
    scripts = tmp_path / "scripts"
    scripts.mkdir()
    (scripts / "capture.py").write_text("def run(game):\n    game.frame()\n", encoding="utf-8")
    script = read_script(tmp_path, "capture.py")
    supervisor = Supervisor(config)
    try:
        run_ids = [supervisor.run_script(script, [name], {}, wait=False) for name in ("real-0", "real-1")]
        records = [supervisor.wait_for(run_id, timeout_seconds=60) for run_id in run_ids]
        assert all(record is not None and record["status"] == "succeeded" for record in records)
    finally:
        supervisor.stop()
