from __future__ import annotations

import base64
import json
import threading
from pathlib import Path

import pytest

from src.oooonmyoji.actions.builtin import SleepAction
from src.oooonmyoji.config import load_config
from src.oooonmyoji.config.model import JobConfig
from src.oooonmyoji.devices.protocol import DeviceFrame
from src.oooonmyoji.runtime import runner as runner_module
from src.oooonmyoji.workflows.runner import WorkflowRunner

from .workflow_files import write_workflow

TINY_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


class StubDevice:
    width = 1920
    height = 1080

    def capture(self) -> DeviceFrame:
        return DeviceFrame(self.width, self.height, TINY_PNG, format="png")

    def tap(self, x: int, y: int, hold_ms: int = 0) -> None:
        return None

    def close(self) -> None:
        return None


def _write_workflow(
    path: Path,
    workflow_id: str,
    nodes: list[dict[str, object]],
    edges: list[dict[str, object]] | None = None,
    inputs: dict[str, object] | None = None,
    variables: dict[str, object] | None = None,
    limits: dict[str, object] | None = None,
) -> None:
    del edges
    tasks = [
        {
            **node,
            "type": "task",
            "params": node.get("params", {}),
        }
        for node in nodes
        if "action" in node
    ]
    if len(tasks) == 1:
        root_child = str(tasks[0]["id"])
        tree_nodes: list[dict[str, object]] = tasks
    else:
        root_child = "main"
        tree_nodes = [
            {"id": "main", "type": "sequence", "children": [str(node["id"]) for node in tasks]},
            *tasks,
        ]
    payload: dict[str, object] = {
        "schema_version": 4,
        "id": workflow_id,
        "version": "3.0.0",
        "resolution": [1920, 1080],
        "root": "root",
        "inputs": inputs or {},
        "variables": variables or {},
        "nodes": [{"id": "root", "type": "root", "children": [root_child]}, *tree_nodes],
    }
    if limits is not None:
        payload["limits"] = limits
    write_workflow(path / "workflows" / f"{workflow_id}.owf", payload)


def _write_config(path: Path) -> Path:
    (path / "config").mkdir()
    (path / "workflows").mkdir()
    (path / "plugins" / "actions").mkdir(parents=True)
    # 子工作流：截屏成功即成功，缺 ok 输入会报错（inputs required）
    _write_workflow(
        path, "sub",
        [{"id": "s", "action": "core.capture"}],
        [{"from": "s", "event": "success", "to": "$success"}],
        inputs={"ok": {"type": "boolean", "required": True}},
    )
    config_path = path / "config" / "config.json"
    config_path.write_text(json.dumps({
        "schema_version": 2,
        "timezone": "Asia/Shanghai",
        "workflow_dir": "workflows",
        "action_dir": "plugins/actions",
        "instances": [{"id": "fake", "backend": "adb", "adb_serial": "not-connected"}],
        "ocr": {"enabled": False},
        "tasks": [],
        "retry": {"connection_attempts": 1, "capture_attempts": 1, "ocr_attempts": 1, "task_attempts": 1},
        "log_dir": "logs",
        "artifact_dir": "artifacts",
        "save_screenshots": True,
    }), encoding="utf-8")
    return config_path


def _run(config: object, workflow_id: str) -> object:
    job = JobConfig(
        id=f"run-{workflow_id}",
        workflow=workflow_id,
        instance="fake",
        inputs={},
        schedule={"type": "manual"},
        enabled=True,
        retry_enabled=False,
    )
    return WorkflowRunner(config).execute(job, config.instance("fake"))


def _step(record: object, step_id: str) -> dict[str, object] | None:
    for event in record.step_history:
        if event.get("step_id") == step_id:
            return event
    return None


def test_subworkflow_success_receipt(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    config = load_config(_write_config(tmp_path))
    monkeypatch.setattr(runner_module, "connect_at_task_boundary", lambda *args, **kwargs: (StubDevice(), False))
    _write_workflow(tmp_path, "parent_ok", [
        {"id": "cap", "action": "core.capture"},
        {"id": "exec_sub", "action": "workflow.run", "params": {"workflow": "sub", "inputs": {"ok": True}}},
    ], [
        {"from": "cap", "event": "success", "to": "exec_sub"},
        {"from": "exec_sub", "event": "success", "to": "check"},
        {"from": "check", "event": "success", "to": "$success"},
        {"from": "check", "event": "failure", "to": "$failure"},
    ])
    record = _run(config, "parent_ok")
    assert record.status.value == "succeeded"
    step = _step(record, "exec_sub")
    assert step is not None and step["status"] == "succeeded"
    assert step["output"]["status"] == "succeeded"
    assert step["output"]["workflow"] == "sub"


def test_subworkflow_missing_input_fails_call(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # 子工作流缺少必填输入 ok → 节点失败（category config），父走 failure 边
    config = load_config(_write_config(tmp_path))
    monkeypatch.setattr(runner_module, "connect_at_task_boundary", lambda *args, **kwargs: (StubDevice(), False))
    _write_workflow(tmp_path, "parent_bad_input", [
        {"id": "exec_sub", "action": "workflow.run", "params": {"workflow": "sub", "inputs": {}}},
    ], [
        {"from": "exec_sub", "event": "success", "to": "$failure"},
        {"from": "exec_sub", "event": "failure", "to": "$success"},
    ])
    record = _run(config, "parent_bad_input")
    assert record.status.value == "failed"
    step = _step(record, "exec_sub")
    assert step is not None and step["status"] == "failed"
    assert step["error_category"] == "config"
    assert step["output"]["workflow"] == "sub"
    assert step["output"]["status"] == "failed"
    assert step["output"]["error_category"] == "config"


def test_subworkflow_cannot_override_child_runtime_variable(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    config = load_config(_write_config(tmp_path))
    monkeypatch.setattr(runner_module, "connect_at_task_boundary", lambda *args, **kwargs: (StubDevice(), False))
    _write_workflow(
        tmp_path,
        "private_child",
        [{"id": "capture", "action": "core.capture"}],
        variables={"secret": {"type": "string", "default": "internal"}},
    )
    _write_workflow(tmp_path, "parent_private_input", [
        {
            "id": "exec_sub",
            "action": "workflow.run",
            "params": {"workflow": "private_child", "inputs": {"secret": "override"}},
        },
    ])

    record = _run(config, "parent_private_input")

    assert record.status.value == "failed"
    step = _step(record, "exec_sub")
    assert step is not None and step["status"] == "failed"
    assert step["error_category"] == "config"
    assert "not declared: secret" in str(step["error"])


def test_subworkflow_action_failure_is_reported_to_parent(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    config = load_config(_write_config(tmp_path))
    monkeypatch.setattr(runner_module, "connect_at_task_boundary", lambda *args, **kwargs: (StubDevice(), False))
    _write_workflow(tmp_path, "child_fail", [
        {"id": "reject", "action": "core.assert", "params": {"value": False, "message": "child rejected"}},
    ])
    _write_workflow(tmp_path, "parent_child_fail", [
        {"id": "exec_sub", "action": "workflow.run", "params": {"workflow": "child_fail"}},
    ])

    record = _run(config, "parent_child_fail")

    assert record.status.value == "failed"
    parent_step = _step(record, "exec_sub")
    assert parent_step is not None
    assert parent_step["status"] == "failed"
    assert parent_step["error_category"] == "assertion"
    assert parent_step["output"]["status"] == "failed"
    assert parent_step["output"]["error"] == "child rejected"
    child_step = _step(record, "reject")
    assert child_step is not None
    assert child_step["workflow_id"] == "child_fail"
    assert child_step["workflow_path"] == ["parent_child_fail", "child_fail"]
    assert child_step["workflow_depth"] == 1
    # 失败定位：子脚本里的失败节点单独一条路径，父工作流侧也能看出失败落在哪个节点。
    assert child_step["node_path"] == ["root", "reject"]
    assert child_step["error_breadcrumb"] == "root → reject"
    assert record.failed_node_id == "reject"
    assert record.failed_node_breadcrumb == "root → reject"


def test_run_record_keeps_the_failed_node_position(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """多节点工作流失败时，运行记录给出去重后的失败节点与「根 → … → 失败节点」面包屑。"""

    config = load_config(_write_config(tmp_path))
    monkeypatch.setattr(runner_module, "connect_at_task_boundary", lambda *args, **kwargs: (StubDevice(), False))
    _write_workflow(tmp_path, "long_chain", [
        {"id": "warmup", "action": "core.capture"},
        {"id": "reject", "action": "core.assert", "params": {"value": False, "message": "第三步就失败"}},
    ])

    record = _run(config, "long_chain")

    assert record.status.value == "failed"
    assert record.failed_node_id == "reject"
    # 路径只出现一次节点，不会因为父子节点各自报错而重复。
    assert record.failed_node_breadcrumb.count("reject") == 1
    assert record.failed_node_breadcrumb.endswith("reject")


def test_run_record_ignores_selector_recovered_failures(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """被 Selector 回收的失败不算失败位置，运行记录仍然指向真正冒泡上来的节点。"""

    config = load_config(_write_config(tmp_path))
    monkeypatch.setattr(runner_module, "connect_at_task_boundary", lambda *args, **kwargs: (StubDevice(), False))
    parent = {
        "schema_version": 4,
        "id": "parent_recovered",
        "version": "3.0.0",
        "resolution": [1920, 1080],
        "root": "root",
        "inputs": {},
        "variables": {},
        "nodes": [
            {"id": "root", "type": "root", "children": ["choose"]},
            {"id": "choose", "type": "selector", "children": ["miss", "boom"]},
            {"id": "miss", "type": "task", "action": "core.assert", "params": {"value": False, "message": "被回收"}},
            {"id": "boom", "type": "task", "action": "core.assert", "params": {"value": False, "message": "真失败"}},
        ],
    }
    write_workflow(tmp_path / "workflows" / "parent_recovered.owf", parent)

    record = _run(config, "parent_recovered")

    assert record.status.value == "failed"
    assert record.failed_node_id == "boom"
    assert record.failed_node_breadcrumb is not None and record.failed_node_breadcrumb.endswith("boom")
    assert "miss" not in record.failed_node_breadcrumb


def test_selector_recovery_reclassifies_failed_subworkflow_descendants(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    config = load_config(_write_config(tmp_path))
    monkeypatch.setattr(runner_module, "connect_at_task_boundary", lambda *args, **kwargs: (StubDevice(), False))
    _write_workflow(tmp_path, "child_fail", [
        {"id": "reject", "action": "core.assert", "params": {"value": False, "message": "child rejected"}},
    ])
    parent = {
        "schema_version": 4,
        "id": "parent_fallback",
        "version": "3.0.0",
        "resolution": [1920, 1080],
        "root": "root",
        "inputs": {},
        "variables": {},
        "nodes": [
            {"id": "root", "type": "root", "children": ["choose"]},
            {"id": "choose", "type": "selector", "children": ["exec_sub", "fallback"]},
            {"id": "exec_sub", "type": "task", "action": "workflow.run", "params": {"workflow": "child_fail"}},
            {"id": "fallback", "type": "task", "action": "core.log", "params": {"message": "fallback"}},
        ],
    }
    write_workflow(tmp_path / "workflows" / "parent_fallback.owf", parent)

    record = _run(config, "parent_fallback")

    assert record.status.value == "succeeded"
    child_events = [event for event in record.step_history if event.get("step_id") == "reject"]
    assert [event["status"] for event in child_events] == ["failed", "branch_miss"]
    assert child_events[-1]["original_status"] == "failed"
    assert child_events[-1]["recovered_by"] == "choose"
    assert child_events[-1]["recovered_via"] == "exec_sub"


def test_subworkflow_timeout_is_reported_to_parent(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    config = load_config(_write_config(tmp_path))
    monkeypatch.setattr(runner_module, "connect_at_task_boundary", lambda *args, **kwargs: (StubDevice(), False))
    _write_workflow(
        tmp_path,
        "child_timeout",
        [{"id": "wait", "action": "core.sleep", "params": {"seconds": 1}}],
        limits={"timeout_seconds": 0.05, "max_steps": 100},
    )
    _write_workflow(tmp_path, "parent_child_timeout", [
        {"id": "exec_sub", "action": "workflow.run", "params": {"workflow": "child_timeout"}},
    ])

    record = _run(config, "parent_child_timeout")

    assert record.status.value == "failed"
    parent_step = _step(record, "exec_sub")
    assert parent_step is not None
    assert parent_step["status"] == "failed"
    assert parent_step["error_category"] == "workflow_timeout"
    assert parent_step["output"]["status"] == "failed"
    assert parent_step["output"]["error_category"] == "workflow_timeout"


def test_subworkflow_cancellation_reaches_parent_with_receipt(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    config = load_config(_write_config(tmp_path))
    monkeypatch.setattr(runner_module, "connect_at_task_boundary", lambda *args, **kwargs: (StubDevice(), False))
    _write_workflow(tmp_path, "child_cancel", [
        {"id": "wait", "action": "core.sleep", "params": {"seconds": 1}},
    ])
    _write_workflow(tmp_path, "parent_child_cancel", [
        {"id": "exec_sub", "action": "workflow.run", "params": {"workflow": "child_cancel"}},
    ])
    cancel_event = threading.Event()
    # 子脚本一进入睡眠就触发取消：此时父节点已开始执行，避免依赖真实时钟的竞态。
    original_sleep = SleepAction.execute

    def cancelling_sleep(self: SleepAction, context: object, arguments: dict[str, object]) -> object:
        cancel_event.set()
        return original_sleep(self, context, arguments)

    monkeypatch.setattr(SleepAction, "execute", cancelling_sleep)
    job = JobConfig(
        id="run-parent-child-cancel",
        workflow="parent_child_cancel",
        instance="fake",
        inputs={},
        schedule={"type": "manual"},
        enabled=True,
        retry_enabled=False,
    )

    record = WorkflowRunner(config).execute(job, config.instance("fake"), cancel_event=cancel_event)

    assert record.status.value == "cancelled"
    parent_step = _step(record, "exec_sub")
    assert parent_step is not None
    assert parent_step["status"] == "cancelled"
    assert parent_step["output"]["status"] == "cancelled"
    assert parent_step["output"]["error_category"] == "cancelled"


def test_subworkflow_missing_file_fails_call(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    config = load_config(_write_config(tmp_path))
    monkeypatch.setattr(runner_module, "connect_at_task_boundary", lambda *args, **kwargs: (StubDevice(), False))
    _write_workflow(tmp_path, "parent_missing", [
        {"id": "exec_sub", "action": "workflow.run", "params": {"workflow": "no_such_workflow"}},
    ], [
        {"from": "exec_sub", "event": "success", "to": "$failure"},
        {"from": "exec_sub", "event": "failure", "to": "$success"},
    ])
    record = _run(config, "parent_missing")
    assert record.status.value == "failed"
    step = _step(record, "exec_sub")
    assert step is not None and step["status"] == "failed"
    assert step["error_category"] in {"config", "workflow"}
    assert "no_such_workflow" in str(step["error"])


def test_subworkflow_recursion_is_blocked(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    config = load_config(_write_config(tmp_path))
    monkeypatch.setattr(runner_module, "connect_at_task_boundary", lambda *args, **kwargs: (StubDevice(), False))
    _write_workflow(tmp_path, "recursive", [
        {"id": "exec_sub", "action": "workflow.run", "params": {"workflow": "recursive"}},
    ], [
        {"from": "exec_sub", "event": "success", "to": "$failure"},
        {"from": "exec_sub", "event": "failure", "to": "$success"},
    ])
    record = _run(config, "recursive")
    assert record.status.value == "failed"
    step = _step(record, "exec_sub")
    assert step is not None and step["status"] == "failed"
    assert "recursive" in str(step["error"])


def test_subworkflow_screenshot_thumbnail_in_parent_events(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # 子脚本里截的屏，会作为父节点的截图产物进入事件文件（缩略图）
    config = load_config(_write_config(tmp_path))
    monkeypatch.setattr(runner_module, "connect_at_task_boundary", lambda *args, **kwargs: (StubDevice(), False))
    _write_workflow(tmp_path, "parent_snap", [
        {"id": "exec_sub", "action": "workflow.run", "params": {"workflow": "sub", "inputs": {"ok": True}}},
    ], [
        {"from": "exec_sub", "event": "success", "to": "$success"},
    ])
    events_path = tmp_path / "artifacts" / "runs" / "events-latest.jsonl"
    job = JobConfig(
        id="run-snap", workflow="parent_snap", instance="fake", inputs={},
        schedule={"type": "manual"}, enabled=True, retry_enabled=False,
    )
    WorkflowRunner(config).execute(job, config.instance("fake"), events_file=events_path)
    lines = [json.loads(line) for line in events_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    parent_steps = [line for line in lines if line["type"] == "step" and line["step_id"] == "exec_sub"]
    parent_step = parent_steps[-1]  # 最后一条是完成态（之前有 running 事件）
    assert parent_step["step"]["status"] == "succeeded"
    assert parent_step["thumbnail"]  # 子脚本截屏成为父节点截图产物
    assert Path(parent_step["screenshot"]).is_file()
