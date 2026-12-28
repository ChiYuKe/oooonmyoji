"""Compatibility exports for annotated screenshots."""

from autoflow.runtime.debug import (
    ACTUAL_COLOR as ACTUAL_COLOR,
    MATCH_COLOR as MATCH_COLOR,
    ORIGIN_COLOR as ORIGIN_COLOR,
    ROI_COLOR as ROI_COLOR,
    DebugStepRecorder,
    is_screen_step,
)

__all__ = ["DebugStepRecorder", "is_screen_step"]
