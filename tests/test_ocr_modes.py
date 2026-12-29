import sys

import pytest

from autoflow.vision import paddle


@pytest.mark.parametrize('backend,auto,expected', [
    ('gpu', True, ['gpu', 'directml', 'cpu']),
    ('directml', True, ['directml', 'cpu']),
    ('directml', False, ['directml']),
    ('gpu', False, ['gpu']),
    ('cpu', False, ['cpu']),
])
def test_worker_backend_order(monkeypatch, backend, auto, expected):
    monkeypatch.setenv('ONMYOJI_OCR_BACKEND', backend)
    monkeypatch.setenv('ONMYOJI_OCR_AUTO', '1' if auto else '0')
    monkeypatch.setenv('ONMYOJI_OCR_DIRECTML', '1')
    monkeypatch.setitem(sys.modules, 'torch', None)
    monkeypatch.setattr(paddle, '_worker_engine', None)
    monkeypatch.setattr(paddle, '_worker_error', None)
    calls = []

    def fake_paddle(*, use_gpu, **kw):
        calls.append('gpu' if use_gpu else 'cpu')
        if use_gpu:
            raise RuntimeError('CUDA unavailable')
        return object()

    def fake_dml(*args):
        calls.append('directml')
        raise RuntimeError('DirectML unavailable')

    monkeypatch.setattr(paddle, 'PaddleOcrEngine', fake_paddle)
    monkeypatch.setattr(paddle, 'DirectMlOcrEngine', fake_dml)
    paddle._ocr_worker_init('ch', backend != 'cpu', 0.5)
    assert calls == expected
    assert bool(paddle._worker_error) == (expected[-1] != 'cpu')
