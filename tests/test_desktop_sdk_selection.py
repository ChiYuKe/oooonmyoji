"""Model the desktop resource root and an independently updated runtime."""

import shutil
import subprocess
import sys
from pathlib import Path

import pytest


PROBE = '''
from pathlib import Path
import sys

root, runtime = map(Path, sys.argv[1:3])
scenario, expected_error = sys.argv[3:]
sys.path[:0] = [str(runtime), str(root)]
if scenario == 'preloaded':
    import autoflow
    assert autoflow.OLD
before = sys.path.copy(), sys.meta_path.copy()
try:
    import src.oooonmyoji
except ImportError as exc:
    assert expected_error and expected_error in str(exc), str(exc)
else:
    assert not expected_error, scenario
    import autoflow
    sdk_root = root.parent / 'autoflow-device-sdk' if scenario == 'checkout' else root
    assert Path(autoflow.__file__).resolve() == sdk_root / 'autoflow' / '__init__.py'
    assert 'src.autoflow' not in sys.modules
    from src.oooonmyoji import _worker_sdk_path
    with _worker_sdk_path():
        if scenario == 'checkout':
            from multiprocessing import get_context
            from autoflow import probe
            # The OCR pool must import its initializer before any host code runs.
            with get_context('spawn').Pool(1, initializer=probe) as pool:
                assert pool.apply_async(probe).get(timeout=8) == autoflow.__file__
        else:
            assert sys.path == before[0]
    assert sys.path == before[0]
    try:
        with _worker_sdk_path():
            raise RuntimeError('cancel')
    except RuntimeError:
        pass
finally:
    assert before == (sys.path, sys.meta_path)
'''


@pytest.mark.parametrize(('scenario', 'error'), [
    ('checkout', ''),
    ('stale', ''),
    ('preloaded', 'Conflicting AutoFlow'),
    ('missing', 'Missing or ambiguous'),
    ('wrong-version', 'Unexpected desktop AutoFlow version'),
    ('broken', 'simulated import failure'),
])
def test_desktop_sdk_selection(tmp_path, scenario, error):
    root = (tmp_path / 'Studio resources').resolve()
    runtime = tmp_path / 'runtime'
    host = Path(__file__).resolve().parents[1] / 'src' / 'oooonmyoji' / '__init__.py'
    (root / 'app').mkdir(parents=True)
    if scenario != 'checkout':
        (root / 'app/package.json').write_text('{}', encoding='utf8')
    (root / 'src/oooonmyoji').mkdir(parents=True)
    shutil.copy2(host, root / 'src/oooonmyoji')
    if scenario != 'checkout':
        (runtime / 'autoflow').mkdir(parents=True)
        (runtime / 'autoflow/__init__.py').write_text('OLD = True', encoding='utf8')
    version = '9.9.9' if scenario == 'wrong-version' else '0.1.0'
    info = root / f'autoflow_device_sdk-{version}.dist-info'
    info.mkdir()
    (info / 'METADATA').write_text(
        f'Metadata-Version: 2.1\nName: autoflow-device-sdk\nVersion: {version}\n', encoding='utf8')
    if scenario == 'checkout':
        (root.parent / 'autoflow-device-sdk/autoflow').mkdir(parents=True)
        (root.parent / 'autoflow-device-sdk/autoflow/__init__.py').write_text(
            'def probe(): return __file__\n', encoding='utf8')
    elif scenario != 'missing':
        (root / 'autoflow').mkdir()
        code = 'raise ImportError("simulated import failure")' if scenario == 'broken' else 'OLD = False'
        (root / 'autoflow/__init__.py').write_text(code, encoding='utf8')
    subprocess.run([sys.executable, '-I', '-S', '-B', '-c', PROBE, root, runtime, scenario, error],
                   cwd=tmp_path, check=True, timeout=20)
