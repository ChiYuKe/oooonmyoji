"""Action-specific hooks for the graph executor and one-shot action tools."""

from __future__ import annotations

import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Sequence

from ..exceptions import CancelledError, WorkflowError
from ..vision.ocr import OcrResult
from ..vision.template import TemplateMatch
from ..devices.coordinates import Rect
from .session import DeviceSession


class TaskContextImpl(DeviceSession):
    def __init__(
        self,
        *,
        subworkflow_runner: Callable[..., Any] | None = None,
        reward_stats_submitter: Callable[[dict[str, Any]], None] | None = None,
        **kwargs: Any,
    ) -> None:
        super().__init__(**kwargs)
        self.subworkflow_runner = subworkflow_runner
        self.reward_stats_submitter = reward_stats_submitter
        self._action_local = threading.local()
        self._reward_lock = threading.Lock()
        self._reward_capture_index = 0
        self._reward_battle_index = 0
        self._realm_pass_tracker = {
            "initialized": False,
            "confirmed_owned": 0,
            "awarded_since_confirmation": 0,
        }
        self._deadline: float | None = None

    def run_subworkflow(self, workflow: Path | str, inputs: dict[str, Any]) -> tuple[str, Any, str | None, str | None]:
        """运行另一个工作流（由 runner 注入执行器），返回其状态回执。

        Returns: (status, output, error, error_category) —— status 为
        succeeded / failed / cancelled，作为“回执”给调用方步骤使用。
        """

        if self.subworkflow_runner is None:
            raise WorkflowError("subworkflow execution is unavailable")
        return self.subworkflow_runner(workflow, inputs)

    def enqueue_reward_statistics(
        self,
        *,
        category: str,
        layer: int,
        roi: Sequence[int] | None = None,
    ) -> dict[str, Any]:
        """Capture a reward screen and enqueue only its saved path for OCR."""

        if self.reward_stats_submitter is None:
            raise RuntimeError("reward statistics queue is unavailable")
        frame = self.capture()
        with self._reward_lock:
            self._reward_capture_index += 1
            if layer == 1 or self._reward_battle_index == 0:
                self._reward_battle_index += 1
            capture_index = self._reward_capture_index
            battle_index = self._reward_battle_index
        name = f"rewards/reward-{battle_index:04d}-layer-{layer}-capture-{capture_index:04d}.png"
        screenshot = self.save_frame(frame, name)
        actual_roi = None
        if roi is not None:
            values = tuple(int(value) for value in roi)
            if len(values) != 4:
                raise ValueError("reward statistics ROI must contain x, y, width, height")
            actual_roi = list(self.mapper.rect(Rect(*values)).as_tuple())
        payload = {
            "type": "reward_stats_request",
            "run_id": self.run_id,
            "instance_id": self.instance_id,
            "category": category,
            "battle_index": battle_index,
            "layer": layer,
            "capture_index": capture_index,
            "captured_at": datetime.now(timezone.utc).isoformat(),
            "captured_monotonic": time.monotonic(),
            "screenshot": str(screenshot),
            "roi": actual_roi,
        }
        self.reward_stats_submitter(payload)
        return {
            "accepted": True,
            "screenshot": str(screenshot),
            "battle_index": battle_index,
            "layer": layer,
        }

    def observe_realm_pass_reward(self, quantity: int, *, threshold: int) -> dict[str, Any]:
        """Record a reward drop and decide whether the owned count needs confirmation."""

        if quantity < 1:
            raise ValueError("realm pass reward quantity must be positive")
        if threshold < 1:
            raise ValueError("realm pass threshold must be positive")
        with self._reward_lock:
            tracker = self._realm_pass_tracker
            if not tracker["initialized"]:
                return {
                    "estimated_owned": 0,
                    "needs_confirmation": True,
                    "first_detection": True,
                }
            tracker["awarded_since_confirmation"] += quantity
            estimated = tracker["confirmed_owned"] + tracker["awarded_since_confirmation"]
            return {
                "estimated_owned": estimated,
                "needs_confirmation": estimated >= threshold,
                "first_detection": False,
            }

    def confirm_realm_pass_count(self, owned: int, *, threshold: int) -> dict[str, Any]:
        """Anchor reward-based counting to an in-game 'owned' value."""

        if owned < 0:
            raise ValueError("owned realm pass count must be non-negative")
        if threshold < 1:
            raise ValueError("realm pass threshold must be positive")
        with self._reward_lock:
            should_enter = owned >= threshold
            if should_enter:
                # The raid consumes the stock. The next post-raid drop must
                # establish a fresh baseline instead of inheriting 30.
                self._realm_pass_tracker = {
                    "initialized": False,
                    "confirmed_owned": 0,
                    "awarded_since_confirmation": 0,
                }
            else:
                self._realm_pass_tracker = {
                    "initialized": True,
                    "confirmed_owned": owned,
                    "awarded_since_confirmation": 0,
                }
            return {"estimated_owned": owned, "should_enter": should_enter}

    def wait_for(
        self,
        target: object,
        *,
        timeout_seconds: float,
        present: bool = True,
        roi: Sequence[int] | None = None,
        threshold: float = 0.85,
        scale_search: bool = False,
    ) -> list[TemplateMatch]:
        deadline = time.monotonic() + timeout_seconds
        while True:
            self.check_cancelled()
            if isinstance(target, (str, Path)):
                self.capture()
                matches = self.find_template(target, roi=roi, threshold=threshold, scale_search=scale_search)
            else:
                matches = []
            if bool(matches) is present:
                return matches
            if time.monotonic() >= deadline:
                state = "appear" if present else "disappear"
                raise TimeoutError(f"timed out waiting for template to {state}: {target}")
            time.sleep(0.1)

    def wait_for_text(
        self,
        text: str,
        *,
        timeout_seconds: float,
        roi: Sequence[int] | None = None,
        min_confidence: float = 0.0,
        present: bool = True,
    ) -> list[OcrResult]:
        """轮询 OCR 直到指定文本出现/消失（超时抛 TimeoutError）。"""

        deadline = time.monotonic() + timeout_seconds
        while True:
            self.check_cancelled()
            results = self.ocr(roi=roi)
            matched = [result for result in results if text in result.text and result.confidence >= min_confidence]
            if bool(matched) is present:
                return matched
            if time.monotonic() >= deadline:
                state = "出现" if present else "消失"
                raise TimeoutError(f"等待 OCR 文本{state}超时：{text}")
            time.sleep(0.1)

    def check_cancelled(self) -> None:
        action_event = getattr(self._action_local, "cancel_event", None)
        if self.cancel_event.is_set() or (action_event is not None and action_event.is_set()):
            raise CancelledError("task cancellation requested")

    def begin_action(self) -> threading.Event:
        """Create an isolated cancellation token for one Action invocation."""
        return threading.Event()

    def bind_action(self, token: threading.Event) -> None:
        self._action_local.cancel_event = token

    def end_action(self, token: threading.Event) -> None:
        if getattr(self._action_local, "cancel_event", None) is token:
            del self._action_local.cancel_event

    def request_action_cancel(self, token: threading.Event | None = None) -> None:
        target = token or getattr(self._action_local, "cancel_event", None)
        if target is not None:
            target.set()

    def set_deadline(self, deadline: float) -> None:
        self._deadline = deadline
