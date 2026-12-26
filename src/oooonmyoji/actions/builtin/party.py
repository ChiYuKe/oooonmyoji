"""Team readiness is one operation shared by party workflows."""

from __future__ import annotations

from typing import Any

from ..base import ActionResult
from .screens import CompositeAction, ScreenCatalog, Screens, StepFailed


def _nickname(screens: Screens, name: str, *, in_room: bool, seconds: float) -> dict[str, Any] | None:
    state = dict(
        name="teammate" if in_room else "friend",
        texts=[name],
        exact_text=True,
        text_roi=[175, 145, 1680, 87] if in_room else [476, 121, 962, 817],
        min_confidence=0.8,
    )
    try:
        return screens.detect([state], seconds, ocr=True)["match"]
    except StepFailed as exc:
        if exc.result.error_category == "not_matched":
            return None
        raise


class EnsureTeamAction(CompositeAction):
    name = "party.ensure_team"

    def validate_screens(self, catalog: ScreenCatalog, args: dict[str, Any]) -> None:
        for key in ("room", "duo_slot", "trio_slot", "invite_button"):
            catalog.get(key)

    def run(self, screens: Screens, args: dict[str, Any]) -> ActionResult:
        trio = args["team_size"] == 3
        slot = "trio_slot" if trio else "duo_slot"
        names = [args.get("first", "").strip()]
        if trio:
            names.append(args.get("second", "").strip())
        auto = all(names) and len(set(names)) == len(names)
        if screens.wait(slot, 0.3, present=False) is None:
            if auto:
                screens.pause(2)
                for name in names:
                    if screens.wait("room", 2) is None:
                        return ActionResult.failed("left team room before invite", category="not_matched")
                    if screens.wait(slot, 0.3, present=False) is not None:
                        break
                    if trio and _nickname(screens, name, in_room=True, seconds=0) is not None:
                        continue
                    if not screens.tap(slot, 2, optional=True):
                        break
                    friend = _nickname(screens, name, in_room=False, seconds=3)
                    if friend is None:
                        return ActionResult.failed("no unique friend match", category="not_matched")
                    screens.click(friend, ocr=True)
                    screens.tap("invite_button", 8)
                    if trio and _nickname(screens, name, in_room=True, seconds=12) is None:
                        return ActionResult.failed("invited teammate did not join", category="not_matched")
            if screens.wait(slot, 40, present=False) is None:
                return ActionResult.failed("team still has an empty slot", category="not_matched")
        if screens.wait("room", 2) is None:
            return ActionResult.failed("team room not visible", category="not_matched")
        return ActionResult.succeeded({"state": "room"})
