"""Exercise adapter options without importing a native inference backend."""

import sys
from types import ModuleType
from unittest.mock import Mock

import numpy as np
import pytest

from autoflow.vision.paddle import PaddleOcrEngine


@pytest.mark.parametrize('gpu,device', [(False, 'cpu'), (True, 'gpu:0')])
def test_paddle_prediction_contract(monkeypatch, gpu, device):
    constructor = Mock()
    constructor.return_value.predict.return_value = []
    module = ModuleType('paddleocr')
    monkeypatch.setattr(module, 'PaddleOCR', constructor, raising=False)
    monkeypatch.setitem(sys.modules, 'paddleocr', module)
    paddle = Mock()
    paddle.is_compiled_with_cuda.return_value = True
    paddle.device.cuda.device_count.return_value = 1
    monkeypatch.setitem(sys.modules, 'paddle', paddle)
    image = np.zeros((16, 16, 3), dtype=np.uint8)
    engine = PaddleOcrEngine(language='ch', use_gpu=gpu)
    try:
        assert engine.recognize(image) == []
        options = dict(lang='ch', device=device, use_doc_orientation_classify=False,
                       use_doc_unwarping=False, use_textline_orientation=True)
        if not gpu:
            options['enable_mkldnn'] = False
        constructor.assert_called_once_with(**options)
        constructor.return_value.predict.assert_called_once_with(image)
    finally:
        engine.close()