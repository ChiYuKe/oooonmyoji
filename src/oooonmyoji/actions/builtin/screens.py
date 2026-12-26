"""Shared, per-execution screen operations. All device work uses registered actions."""

from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import Any

from ..base import Action, ActionResult, ActionStatus
from ..registry import ActionRegistry
from .detection import _state_candidates


class StepFailed(Exception):
    def __init__(self, result: ActionResult) -> None:
        super().__init__(result.error)
        self.result = result


class ScreenCatalog:
    def __init__(self, root: Path, catalog: str) -> None:
        self.root = root
        self.checked: dict[str, dict[str, Any]] = {}
        if not re.fullmatch(r"[\w-]+", catalog):
            raise ValueError("invalid screen catalog name")
        path = (root / "assets" / "screens" / f"{catalog}.json").resolve()
        if not path.is_relative_to(root.resolve()):
            raise ValueError("screen catalog escapes project root")
        try:
            self.entries = json.loads(path.read_text(encoding="utf-8-sig"))
        except OSError as exc:
            raise ValueError(f"cannot load screen catalog {catalog}: {exc}") from exc
        if not isinstance(self.entries, dict):
            raise ValueError("screen catalog must be an object")

    def get(self, key: str) -> dict[str, Any]:
        if key in self.checked:
            return self.checked[key]
        entry = self.entries.get(key)
        if not isinstance(entry, dict):
            raise ValueError(f"unknown screen: {key}")
        templates = entry.get("templates", [entry.get("template")])
        if not isinstance(templates, list) or not templates or ("template" in entry and "templates" in entry):
            raise ValueError(f"expected template or templates for {key}")
        for template in templates:
            if not isinstance(template, str) or Path(template).is_absolute() or ".." in Path(template).parts:
                raise ValueError(f"invalid template path for {key}")
            path = (self.root / template).resolve()
            if not path.is_relative_to(self.root.resolve()) or not path.is_file():
                raise ValueError(f"missing template for {key}: {template}")
        roi = entry.get("roi")
        if roi is not None and (
            not isinstance(roi, list) or len(roi) != 4 or not all(isinstance(x, int) for x in roi) or min(roi[:2]) < 0 or min(roi[2:]) <= 0
        ):
            raise ValueError(f"invalid ROI for {key}")
        self.checked[key] = _state_candidates([entry])[0]
        return self.checked[key]


class Screens(ScreenCatalog):
    def __init__(self, registry: ActionRegistry, context: Any, catalog: str) -> None:
        super().__init__(Path(context.template_root), catalog)
        self.registry = registry
        self.context = context

    def call(self, name: str, **params: Any) -> Any:
        self.context.check_cancelled()
        result = self.registry.get(name).action.execute(self.context, params)
        if result.status != ActionStatus.SUCCEEDED:
            raise StepFailed(result)
        return result.output

    def pause(self, seconds: float) -> None:
        self.call("core.sleep", seconds=seconds)

    def detect(self, states: list[dict[str, Any]], seconds: float, *, ocr: bool = False) -> dict[str, Any]:
        end = time.monotonic() + seconds
        while True:
            try:
                return self.call("vision.detect_state", states=states, allow_ocr=ocr)
            except StepFailed as exc:
                left = end - time.monotonic()
                if exc.result.error_category != "not_matched" or left <= 0:
                    raise
                self.pause(min(0.25, left))

    def wait(self, key: str, seconds: float, *, present: bool = True) -> dict[str, Any] | None:
        entry = self.get(key)
        params = {k: entry[k] for k in ("roi", "threshold", "scale_search") if k in entry}
        try:
            if "templates" in entry:
                if not present:
                    raise ValueError("absence checks require one template")
                return self.call("vision.wait_any", templates=entry["templates"], timeout_seconds=seconds, **params)["match"]
            result = self.call("vision.wait_template", template=entry["template"], present=present, timeout_seconds=seconds, allow_timeout=True, **params)
            if result["timed_out"]:
                return None
            return result["matches"][0] if present else {}
        except StepFailed as exc:
            if exc.result.error_category == "not_matched":
                return None
            raise

    def click(self, match: dict[str, Any], *, page: bool = False, ocr: bool = False, success: str = "") -> None:
        params: dict[str, Any] = dict(
            match=match, revalidate=not ocr, verify_gone=not page and not ocr, verify_timeout_seconds=3, random_offset=6, random_interval=[0.1, 0.2]
        )
        if success:
            params.update(disappeared_states=[self.get(success)], disappeared_state_timeout_seconds=15)
        self.call("input.tap_match", **params)
        if page:
            self.pause(0.4)

    def tap(self, key: str, seconds: float, *, success: str = "", optional: bool = False, page: bool = False) -> bool:
        for attempt in range(3):
            match = self.wait(key, seconds if not attempt else 0.3)
            if match is None:
                if optional:
                    return False
                raise StepFailed(ActionResult.failed(f"screen not found: {key}", category="not_matched"))
            try:
                self.click(match, page=page, success=success)
                return True
            except StepFailed as exc:
                # Never replay a completed click when only the destination check failed.
                if (exc.result.output or {}).get("verified_gone"):
                    raise
                if exc.result.error_category != "vision" or attempt == 2:
                    raise
                self.pause(0.3)
        return False


class CompositeAction(Action):
    def __init__(self, registry: ActionRegistry) -> None:
        self.registry = registry

    def validate_screens(self, catalog: ScreenCatalog, args: dict[str, Any]) -> None:
        raise NotImplementedError

    def execute(self, context: Any, arguments: dict[str, Any]) -> ActionResult:
        try:
            screens = Screens(self.registry, context, arguments.get("catalog", "party"))
            self.validate_screens(screens, arguments)
            return self.run(screens, arguments)
        except StepFailed as exc:
            return exc.result
        except (KeyError, ValueError) as exc:
            return ActionResult.failed(str(exc), category="workflow")

    def run(self, screens: Screens, args: dict[str, Any]) -> ActionResult:
        raise NotImplementedError


class TapScreenAction(CompositeAction):
    name = "screen.tap"

    def validate_screens(self, catalog: ScreenCatalog, args: dict[str, Any]) -> None:
        catalog.get(args["screen"])
        if args.get("success_screen"):
            catalog.get(args["success_screen"])

    def run(self, screens: Screens, args: dict[str, Any]) -> ActionResult:
        screens.tap(args["screen"], args.get("timeout_seconds", 20), success=args.get("success_screen", ""))
        return ActionResult.succeeded({"state": args["screen"]})


class RunRulesAction(CompositeAction):
    name = "screen.run_rules"

    def validate_screens(self, catalog: ScreenCatalog, args: dict[str, Any]) -> None:
        rules = args["rules"]
        required = args.get("require_seen", "")
        _state_candidates([catalog.get(rule["screen"]) for rule in rules])
        for rule in rules:
            op = rule["operation"]
            if op not in {"tap", "page", "wait", "done"}:
                raise ValueError(f"unknown screen operation: {op}")
            if rule.get("optional_before"):
                if op not in {"tap", "page"}:
                    raise ValueError("optional_before requires a click operation")
                catalog.get(rule["optional_before"])
        if not any(r["operation"] == "done" for r in rules):
            raise ValueError("rules require a done screen")
        if required and not any(r["screen"] == required and r["operation"] != "done" for r in rules):
            raise ValueError(f"missing non-terminal rule for {required}")

    def run(self, screens: Screens, args: dict[str, Any]) -> ActionResult:
        rules = args["rules"]
        required = args.get("require_seen", "")
        states = [dict(screens.get(rule["screen"]), priority=len(rules) - i) for i, rule in enumerate(rules)]
        handlers = {state["name"]: rule for state, rule in zip(states, rules, strict=True)}
        seen = not required
        timeout = args.get("state_timeout_seconds", 30)
        budget = args.get("max_iterations", 48)
        if budget < 1:
            raise ValueError("max_iterations must be positive")
        for iteration in range(1, budget + 1):
            candidates = [s for s in states if seen or handlers[s["name"]]["operation"] != "done"]
            try:
                current = screens.detect(candidates, timeout)["state"]
            except StepFailed as exc:
                if exc.result.error_category != "not_matched":
                    raise
                expected = [handlers[s["name"]]["screen"] for s in candidates]
                return ActionResult.failed(
                    f"no screen matched within {timeout}s at iteration {iteration}, expected {expected}",
                    category="not_matched",
                )
            rule = handlers[current]
            key, op = rule["screen"], rule["operation"]
            seen = seen or key == required
            if hasattr(screens.context, "log"):
                screens.context.log("画面规则", screen=key, operation=op, iteration=iteration)
            if op == "done":
                return ActionResult.succeeded({"state": current, "iterations": iteration})
            if op == "wait":
                screens.pause(0.4)
                continue
            if rule.get("optional_before"):
                screens.tap(rule["optional_before"], 0.2, optional=True)
            # A transition between classification and click is normal. Re-observe before acting.
            screens.tap(key, 0.3, optional=True, page=op == "page")
        return ActionResult.failed(f"screen rules exhausted {budget} iterations, last screen: {current}", category="iteration_limit")
