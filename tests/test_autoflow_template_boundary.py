"""Prove that a separate scripts project runs on the installed wheel alone."""

import json
from pathlib import Path
import subprocess


def test_detached_script_project(sdk_wheel_python, tmp_path: Path) -> None:
    # Use a fresh project, not the SDK checkout or a copy of the host application.
    project = tmp_path / "new project"
    scripts = project / "scripts"
    scripts.mkdir(parents=True)
    (scripts / "_local.py").write_text("VALUE = 42\n", encoding="utf8")
    (scripts / "demo.py").write_text(
        "from autoflow import Game\n"
        "from scripts._local import VALUE\n"
        "import sys\n"
        "def run(game: Game, count: int = 1):\n"
        "    game.check()\n"
        "    assert not any(m.split('.')[0] in ('src', 'oooonmyoji') for m in sys.modules)\n"
        "    return VALUE * count\n",
        encoding="utf8",
    )
    (project / "frames.json").write_text("[{}]", encoding="utf8")

    def cli(*args: str) -> dict:
        result = subprocess.run(
            [sdk_wheel_python, "-I", "-B", "-X", "utf8", "-m", "autoflow", "--root", project, *args],
            check=True, cwd=tmp_path, capture_output=True, encoding="utf8", timeout=30,
        )
        return json.loads(result.stdout)

    assert cli("list-scripts")["scripts"] == ["demo.py"]
    assert cli("check", "demo.py")["defaults"] == {"count": 1}
    replay = cli("replay", "demo.py", "--frames", "frames.json", "--inputs", json.dumps({"count": 2}))
    assert replay["status"] == "succeeded"
    assert replay["output"] == 84
    assert replay["taps"] == []


def test_host_preserves_only_project_policies(tmp_path: Path) -> None:
    from autoflow.runtime import artifact_paths as core_paths
    from autoflow.runtime.runner import DeviceRun as CoreRun
    from src.oooonmyoji.runtime import artifact_paths as host_paths
    from src.oooonmyoji.runtime.runner import DeviceRun

    assert DeviceRun.connect_backend is CoreRun.connect_backend
    assert DeviceRun.artifact_path is host_paths.run_artifact_dir
    for instance in ("reward-stats", "mcp-runs"):
        path = DeviceRun.artifact_path(tmp_path, instance, "run-1")
        assert path == core_paths.instance_artifact_dir(tmp_path, instance, reserved=frozenset({instance})) / "run-1"
        assert path != tmp_path / instance / "run-1"
    assert DeviceRun.artifact_path(tmp_path, "alpha", "run-1") == core_paths.run_artifact_dir(tmp_path, "alpha", "run-1")
