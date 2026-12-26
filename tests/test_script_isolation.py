"""Exercise the actual task runner with all graph and action imports disabled."""

import json
import subprocess
import sys
from pathlib import Path


def test_isolated_python_device_session(tmp_path):
    (tmp_path / "scripts").mkdir()
    name = "probe.py"
    (tmp_path / "scripts" / name).write_text(
        """def run(game, fail=False):
    with game.step("probe"):
        game.log("ready", index=game.index)
        assert not hasattr(game.context, "run_subworkflow")
        assert not hasattr(game.context, "begin_action")
        if fail:
            raise ValueError("expected")
        game.tap(42, 30)
        return game.count
""", encoding="utf8")
    config = tmp_path / "settings.json"
    config.write_text(json.dumps({"schema_version": 2, "instances": [{"id": "fake", "backend": "adb", "adb_serial": "fake"}]}))
    probe = """
import json, sys, threading
from pathlib import Path
from unittest.mock import Mock, patch

class DenyGraph:
    def find_spec(self, fullname, *args):
        if fullname.startswith(('src.oooonmyoji.actions', 'src.oooonmyoji.workflows',
                                'src.oooonmyoji.runtime.context', 'src.oooonmyoji.cli')):
            raise AssertionError(fullname)
sys.meta_path.insert(0, DenyGraph())
from src.oooonmyoji.script_cli import main
from src.oooonmyoji.config import load_config
from src.oooonmyoji.runtime.runner import TaskRunner
from src.oooonmyoji.runtime.scripts import ScriptJob, read_script
from src.oooonmyoji.runtime.supervisor import Supervisor

path = Path(sys.argv[1])
assert main(['--config', str(path), 'run-script', 'probe.py', '--check']) == 0
config = load_config(path, devices_only=True)
runner = TaskRunner(config)
script = read_script(path.parent, 'probe.py')
for outcome in ('succeeded', 'failed', 'cancelled'):
    job = ScriptJob('probe', script, 'fake', {'fail': outcome == 'failed'}, index=1, count=2)
    event = threading.Event()
    if outcome == 'cancelled':
        event.set()
    device = Mock(width=1920, height=1080)
    with patch('src.oooonmyoji.runtime.runner.connect_at_task_boundary', return_value=(device, False)):
        record = runner.execute(job, config.instance('fake'), cancel_event=event)
    assert record.status.value == outcome, record.error
    if outcome == 'cancelled':
        device.close.assert_not_called()
    else:
        device.close.assert_called_once()
    assert record.script == 'probe.py' and record.source_hash == script.file_hash
    assert not {'workflow_id', 'workflow_file_hash', 'failed_node_id', 'plugin_id'} & record.to_dict().keys()
    stream = [json.loads(line) for line in Path(record.details['events_file']).read_text('utf8').splitlines()]
    assert stream[-1]['status'] == outcome
    if outcome == 'succeeded':
        assert record.output == 2
        assert [row['type'] for row in stream] == ['run_started','step','script_log','step','run_finished']
        assert stream[2]['fields'] == {'index': 1}
        device.tap.assert_called_once()
    else:
        device.tap.assert_not_called()
    if outcome == 'failed':
        assert record.failed_step and record.step_history[-1]['source']['line'] == 7
assert not (path.parent / 'workflows').exists()
assert not (path.parent / 'plugins').exists()
"""
    subprocess.run([sys.executable, "-c", probe, str(config)], cwd=Path(__file__).resolve().parents[1], check=True)
