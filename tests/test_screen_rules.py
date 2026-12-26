"""Run the real detector, click verification and engine on synthetic device frames."""

import json
from unittest.mock import call
from pathlib import Path
from unittest.mock import Mock

import cv2
import numpy as np
import pytest

from src.oooonmyoji.actions import ActionResult, build_action_registry
from src.oooonmyoji.actions.builtin.screens import ScreenCatalog, Screens, StepFailed
from src.oooonmyoji.devices.coordinates import CoordinateMapper
from src.oooonmyoji.devices.protocol import DeviceFrame
from src.oooonmyoji.runtime.context import TaskContextImpl
from src.oooonmyoji.vision.template import TemplateMatcher
from src.oooonmyoji.workflows.engine import WorkflowEngine
from src.oooonmyoji.workflows.loader import WorkflowLoader

ROOT = Path(__file__).resolve().parents[1]


class ReplayDevice:
    def __init__(self):
        self.catalog = ScreenCatalog(ROOT, "party")
        self.frames = []
        self.clicks = []
        self.transient = set()

    def frame(self, *keys):
        pixels = np.zeros((1080, 1920, 3), dtype=np.uint8)
        for key in keys:
            screen = self.catalog.get(key)
            x, y, w, h = screen["roi"]
            path = ROOT / (screen.get("template") or screen["templates"][0])
            tile = cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
            th, tw = tile.shape[:2]
            assert tw <= w and th <= h
            pixels[y : y + th, x : x + tw] = tile
        self.frames.append(DeviceFrame(1920, 1080, pixels))
        if keys == ("battle",):
            self.transient.add(id(self.frames[-1]))

    def capture(self):
        return self.frames.pop(0) if id(self.frames[0]) in self.transient else self.frames[0]

    def tap(self, x, y, hold_ms):
        self.clicks.append((x, y))
        self.frames.pop(0)


@pytest.fixture
def replay(tmp_path):
    device = ReplayDevice()
    mapper = CoordinateMapper(1920, 1080, 1920, 1080)
    ctx = TaskContextImpl(
        device=device, mapper=mapper, template_matcher=TemplateMatcher(mapper), template_root=ROOT, artifact_dir=tmp_path, ocr_engine=None, logger=Mock()
    )
    registry = build_action_registry(ROOT / "plugins/actions")
    return device, ctx, registry


def test_real_captain_clears_leftovers_then_counts_one_battle(replay):
    device, ctx, registry = replay
    device.frame("room", "souls_reward")
    device.frame("room", "challenge")
    device.frame("battle")
    device.frame("souls_reward")
    device.frame("room")
    workflow = WorkflowLoader(ROOT / "workflows", registry, project_root=ROOT).load("souls_party_captain_stable")
    inputs = {"运行轮数": 1, "队伍人数": 2, "队友昵称": "", "队友二昵称": ""}
    result = WorkflowEngine(workflow, registry, ctx, inputs).run()
    assert result.status.value == "succeeded", result.error
    assert result.output["recover"]["iterations"] == 2
    assert result.output["settle"]["state"] == "room"
    assert len(device.clicks) == 3
    assert device.clicks[1][0] >= 1669


def test_early_room_does_not_finish_a_round(replay):
    device, ctx, registry = replay
    device.frame("room")
    result = registry.get("screen.run_rules").action.execute(
        ctx,
        {
            "rules": [{"screen": "souls_reward", "operation": "page"}, {"screen": "room", "operation": "done"}],
            "require_seen": "souls_reward",
            "state_timeout_seconds": 0,
        },
    )
    assert result.error_category == "not_matched"
    assert not device.clicks


@pytest.mark.parametrize(
    "rules",
    [
        [{"screen": "room", "operation": "tap"}],
        [{"screen": "missing", "operation": "done"}],
        [{"screen": "room", "operation": "tap"}, {"screen": "room", "operation": "done"}],
        [{"screen": "room", "operation": "done", "optional_before": "checkbox"}],
    ],
)
def test_invalid_rules_never_touch_device(replay, rules):
    device, ctx, registry = replay
    result = registry.get("screen.run_rules").action.execute(ctx, {"rules": rules})
    assert result.error_category == "workflow"
    assert not device.clicks


def test_catalog_rejects_missing_templates_and_invalid_paths(tmp_path):
    directory = tmp_path / "assets/screens"
    directory.mkdir(parents=True)
    (directory / "party.json").write_text(json.dumps({"room": {"name": "room", "template": "missing.png"}}))
    with pytest.raises(ValueError, match="missing template"):
        ScreenCatalog(tmp_path, "party").get("room")
    with pytest.raises(ValueError, match="invalid screen catalog"):
        ScreenCatalog(tmp_path, "../party")


def test_never_retry_after_target_disappeared(replay):
    _, ctx, registry = replay
    screens = Screens(registry, ctx, "party")
    screens.wait = Mock(return_value={"template": "button.png"})
    screens.click = Mock(side_effect=StepFailed(ActionResult.failed("next screen missing", category="vision", output={"verified_gone": True})))
    with pytest.raises(StepFailed, match="next screen missing"):
        screens.tap("challenge", 1, success="battle")
    screens.click.assert_called_once()


def test_trio_invites_only_absent_friend(replay):
    _, ctx, registry = replay
    screens = Screens(registry, ctx, "party")
    screens.wait = Mock(side_effect=[None, {}, None, {}, None, {}, {}])
    screens.pause = Mock()
    screens.detect = Mock(
        side_effect=[
            {"match": {"text": "甲"}},
            StepFailed(ActionResult.failed("missing", category="not_matched")),
            {"match": {"text": "乙"}},
            {"match": {"text": "乙"}},
        ]
    )
    screens.tap = Mock(return_value=True)
    screens.click = Mock()
    result = registry.get("party.ensure_team").action.run(screens, {"team_size": 3, "first": "甲", "second": "乙"})
    assert result.output == {"state": "room"}
    assert screens.tap.call_args_list == [call("trio_slot", 2, optional=True), call("invite_button", 8)]
    screens.click.assert_called_once_with({"text": "乙"}, ocr=True)
    assert all(c.args[0][0]["exact_text"] for c in screens.detect.call_args_list)
