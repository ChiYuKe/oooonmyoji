"""Compatibility entry for the shared OCR dispatcher."""

import sys

from autoflow.runtime import ocr_dispatch as _dispatch
from autoflow.runtime.ocr_dispatch import OcrDispatcher

__all__ = ['OcrDispatcher']
sys.modules[__name__] = _dispatch