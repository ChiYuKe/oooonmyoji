"""Exercise Windows OCR isolation in disposable interpreters only."""

import subprocess
import sys

import pytest


@pytest.mark.skipif(sys.platform != 'win32', reason='Windows CUDA DLL isolation')
@pytest.mark.parametrize('scenario', ['optional', 'preloaded', 'failure'])
def test_ocr_worker_boundary(scenario):
    probe = '''
import sys
from types import ModuleType
from autoflow.vision import paddle as adapter
scenario = sys.argv[1]
original = ModuleType('torch')
if scenario == 'preloaded':
    sys.modules['torch'] = original

class FakeEngine:
    def __init__(self, **kwargs):
        assert 'torch' in sys.modules and sys.modules['torch'] is None
        if scenario == 'failure':
            raise OSError('test DLL error')

    def recognize(self, image):
        return [image]

adapter.PaddleOcrEngine = FakeEngine
adapter._ocr_worker_init('ch', True, 0.6)
if scenario == 'optional':
    assert adapter._ocr_worker('sample') == ['sample']
else:
    try:
        adapter._ocr_worker('sample')
    except RuntimeError as exc:
        if scenario == 'preloaded':
            assert sys.modules['torch'] is original and 'main guard' in str(exc)
        else:
            assert 'test DLL error' in str(exc)
    else:
        raise AssertionError('initialization error was lost')
'''
    subprocess.run([sys.executable, '-I', '-c', probe, scenario], check=True, timeout=20)