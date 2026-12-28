import json
import subprocess
import sys
from pathlib import Path


def test_offline_commands_never_import_scripts(tmp_path):
    folder = tmp_path / 'scripts'
    folder.mkdir()
    (folder / '_helper.py').write_text('raise RuntimeError()', encoding='utf8')
    (folder / '任务.py').write_text('raise RuntimeError()\ndef run(game, *, rounds=2): pass\n', encoding='utf8')
    command = [sys.executable, '-m', 'autoflow', '--root', str(tmp_path)]

    def invoke(*args):
        return subprocess.run([*command, *args], cwd=Path(__file__).resolve().parents[1],
                              capture_output=True, text=True, timeout=15)

    listed = invoke('list-scripts')
    assert listed.returncode == 0, listed.stderr
    assert json.loads(listed.stdout)['scripts'] == ['任务.py']
    checked = invoke('check', '任务.py', '--inputs', '{"rounds":3}')
    assert checked.returncode == 0, checked.stderr
    data = json.loads(checked.stdout)
    assert data['defaults'] == {'rounds': 2} and data['inputs'] == {'rounds': 3}
    for invalid in ('[]', '{', '{"rounds":true}'):
        failed = invoke('check', '任务.py', '--inputs', invalid)
        assert failed.returncode == 1 and json.loads(failed.stderr)['error']
    assert not (folder / '__pycache__').exists()