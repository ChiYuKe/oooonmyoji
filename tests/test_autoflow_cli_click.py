"""Exercise the CLI replay boundary using only simulated named observations."""

import json
from pathlib import Path
import subprocess
import sys


def test_replay_clicks_named_target_without_a_device(tmp_path):
    folder = tmp_path / 'scripts'
    folder.mkdir()
    (folder / '_targets.py').write_text('BUTTON = "confirm"\n', encoding='utf8')
    (folder / 'demo.py').write_text(
        'from scripts._targets import BUTTON\n'
        'def run(game):\n'
        '    print("script diagnostic")\n'
        '    return game.click(BUTTON, random_offset=0, random_interval=(0.2, 0.2))\n',
        encoding='utf8',
    )
    (tmp_path / 'frames.json').write_text('[{"confirm":[123,456]},{}]', encoding='utf8')
    process = subprocess.run(
        [sys.executable, '-m', 'autoflow', '--root', str(tmp_path),
         'replay', 'demo.py', '--frames', 'frames.json'],
        cwd=Path(__file__).resolve().parents[1], capture_output=True, text=True, timeout=15,
    )
    assert process.returncode == 0, process.stderr
    result = json.loads(process.stdout)
    assert result['status'] == 'succeeded'
    assert result['output'] is True
    assert result['taps'] == [[123, 456]]
    assert result['elapsed'] >= 0.2
    assert 'script diagnostic' in process.stderr