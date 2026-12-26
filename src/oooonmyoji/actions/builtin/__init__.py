"""Built-in actions exposed to JSON workflows. 按职责拆分为子模块后在本入口聚合导出。"""

from __future__ import annotations

from .screens import CompositeAction, RunRulesAction, TapScreenAction
from .party import EnsureTeamAction
from .basic import CaptureAction, SaveFrameAction, SleepAction, LogAction, AssertAction
from .vision import MatchTemplateAction, OcrAction, WaitTemplateAction, WaitAnyAction
from .detection import DetectStateAction
from .input import TapAction, SwipeAction, KeyAction, TypeTextAction
from .stateflow import TapMatchAction, DismissTemplateUntilTextAction, RecoverStateAction
from .subworkflow import RunWorkflowAction, SelectWorkflowAction, SequenceWorkflowAction
from .text_wait import WaitTextAction, WaitAnyTextAction
from .signal import EmitSignalAction, WaitSignalAction
from .hyakki import DetectObjectsAction, CaptureDatasetAction, HyakkiPlayAction

__all__ = [
    "CompositeAction", "RunRulesAction", "TapScreenAction", "EnsureTeamAction",
    "DetectObjectsAction",
    "CaptureDatasetAction",
    "HyakkiPlayAction",
    "AssertAction",
    "CaptureAction",
    "DetectStateAction",
    "DismissTemplateUntilTextAction",
    "EmitSignalAction",
    "KeyAction",
    "LogAction",
    "MatchTemplateAction",
    "OcrAction",
    "RecoverStateAction",
    "RunWorkflowAction",
    "SaveFrameAction",
    "SelectWorkflowAction",
    "SequenceWorkflowAction",
    "SleepAction",
    "SwipeAction",
    "TapAction",
    "TapMatchAction",
    "TypeTextAction",
    "WaitAnyAction",
    "WaitAnyTextAction",
    "WaitSignalAction",
    "WaitTemplateAction",
    "WaitTextAction",
]
