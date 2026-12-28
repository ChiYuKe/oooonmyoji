import shutil
import subprocess
import sys
from pathlib import Path

import autoflow
from autoflow.runtime.scripts import ScriptJob
from src.oooonmyoji.runtime.scripts import ScriptJob as LegacyJob


def test_standalone_worker_snapshot(tmp_path: Path) -> None:
    assert LegacyJob is ScriptJob
    shutil.copytree(Path(autoflow.__file__).parent, tmp_path / 'autoflow', ignore=shutil.ignore_patterns('__pycache__'))
    scripts = tmp_path / 'scripts'
    scripts.mkdir()
    (scripts / 'demo.py').write_text('from scripts.helper import value\ndef run(game, count=2): return value * count')
    (scripts / 'helper.py').write_text('value = 7')
    code = """
import sys, pickle, queue
from pathlib import Path
sys.path.insert(0, '.')
from autoflow.runtime.scripts import read_script, invoke, ScriptJob
from autoflow.runtime.worker import serve_worker
from autoflow.runtime.records import AtomicJsonStore, ExecutionRecord, RunStatus
from autoflow.sdk.testing import Replay
from autoflow.config import InstanceConfig
script = read_script(Path.cwd(), 'demo.py')
Path('scripts/helper.py').write_text('value = 9')
job = pickle.loads(pickle.dumps(ScriptJob('test', script, 'vm', {})))
commands, control = queue.Queue(), queue.Queue()
commands.put(dict(type='run', job=job, run_id='one'))
commands.put(dict(type='stop'))
store = AtomicJsonStore('result.json')
def execute(task, instance, **opts):
    assert opts['ocr_engine'] == 'vm'
    value = invoke(task.script, Replay([]), task.inputs)
    record = ExecutionRecord(opts['run_id'], task.id, instance.id, RunStatus.SUCCEEDED, details={'value': value})
    store.write(record.to_dict())
    return record
serve_worker(execute, InstanceConfig('vm'), commands, control, None, None, ocr_factory=lambda e,r,i,**kw: i)
control.put(dict(type='stop'))
assert store.read()['details']['value'] == 14
assert invoke(read_script(Path.cwd(), 'demo.py'), Replay([]), {}) == 18
assert 'scripts.helper' not in sys.modules
"""
    subprocess.run([sys.executable, '-I', '-S', '-c', code], cwd=tmp_path, check=True, timeout=15)
