import json
from pathlib import Path
import shutil
import subprocess
import sys

import pytest

import autoflow
from autoflow.config import load_config
from autoflow.exceptions import ConfigError
from src.oooonmyoji.config import load_config as legacy_load
from src.oooonmyoji.vision.ocr import PaddleOcrEngine
from autoflow.vision.paddle import PaddleOcrEngine as PortableEngine


def test_gpu_setting_is_project_local(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv('ONMYOJI_OCR_USE_GPU', '1')
    path = tmp_path / 'config' / 'devices.json'
    path.parent.mkdir()
    data = {'schema_version': 2, 'instances': [{'id': 'one'}]}
    path.write_text(json.dumps(data))
    assert not load_config(path).ocr.use_gpu
    assert load_config(path, ocr_gpu_override=True).ocr.use_gpu
    assert legacy_load(path).ocr.use_gpu
    assert load_config(path).artifact_dir == tmp_path / 'artifacts'
    assert PaddleOcrEngine is PortableEngine
    path.write_text(json.dumps(dict(data, tasks=[])))
    assert 'tasks' not in legacy_load(path).raw
    with pytest.raises(ConfigError):
        load_config(path)


def test_no_inference_dependencies_at_import(tmp_path: Path) -> None:
    shutil.copytree(Path(autoflow.__file__).parent, tmp_path / 'autoflow', ignore=shutil.ignore_patterns('__pycache__'))
    code = """
import sys
from pathlib import Path
sys.path.insert(0, '.')
from autoflow.config import InstanceConfig
from autoflow.vision.paddle import normalize_ocr_result
from autoflow.vision.yolo import YoloDetector, resolve_model
from autoflow.exceptions import VisionError
assert InstanceConfig('sample').package is None
assert normalize_ocr_result(dict(texts=['ok'], scores=[0.9], boxes=[[1,2,3,4]]))[0].x == 1
YoloDetector(Path('absent.pt'))
assert not {'paddle', 'paddleocr', 'ultralytics', 'cv2'} & sys.modules.keys()
try: resolve_model(Path.cwd(), '../outside.pt')
except VisionError: pass
else: raise AssertionError('escaped root')
"""
    subprocess.run([sys.executable, '-I', '-S', '-c', code], cwd=tmp_path, check=True, timeout=15)
