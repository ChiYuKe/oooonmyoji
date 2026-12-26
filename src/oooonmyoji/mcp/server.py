"""stdio MCP entry point for AutoFlow Studio."""

from __future__ import annotations

import argparse
import json
import platform
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
from typing import Any, Callable

from mcp.server import MCPServer
from mcp.types import CallToolResult, ImageContent, TextContent

from .approval import (
    CHANNEL_AUTO,
    CHANNELS,
    DEFAULT_TIMEOUT_SECONDS,
    MODE_ASK,
    MODES,
    RISK_DELETE,
    RISK_EXECUTE,
    RISK_READ,
    RISK_WRITE,
    ApprovalBroker,
)
from .files import FileError, ProjectFiles, summarize_payload
from .maintenance import Maintenance, image_payload
from .service import PROJECT_GUIDE, ProjectContextService
from .workflow_tests import WorkflowTests
from .script_tools import register_script_tools


SERVER_NAME = "autoflow-template-factory"
SERVER_TITLE = "AutoFlow Studio"
SERVER_VERSION = "0.2.0"
PROJECT_ROOT = Path(__file__).resolve().parents[3]
_project_root = PROJECT_ROOT
_config_path: Path | None = None
_service: ProjectContextService | None = None
_approval: ApprovalBroker | None = None
_tests = WorkflowTests()

mcp = MCPServer(
    SERVER_NAME,
    title=SERVER_TITLE,
    version=SERVER_VERSION,
    instructions=PROJECT_GUIDE,
)


@mcp.tool()
def server_info() -> dict[str, Any]:
    """Return the MCP server mode and its current project boundary."""

    config_path = _config_path
    result: dict[str, Any] = {
        "server": SERVER_NAME,
        "server_version": SERVER_VERSION,
        "python_version": platform.python_version(),
        "transport": "stdio",
        "project_root": str(_project_root),
        "config": str(config_path) if config_path is not None else None,
        "write_scope": "workflows/generated/, assets/templates/generated/, plus approval-gated project writes",
        "device_read_tools_enabled": True,
        "execution_tools_enabled": True,
        "execution_requires_approval": True,
        "phase": "python-authoring-and-diagnostics",
    }
    for package in ("mcp", "mcp-types"):
        try:
            result[f"{package.replace('-', '_')}_version"] = version(package)
        except PackageNotFoundError:
            result[f"{package.replace('-', '_')}_version"] = None
    if _service is not None:
        result.update(_service.info())
    # Server policy is authoritative; context metadata must not weaken it.
    result.update(
        execution_tools_enabled=True,
        execution_requires_approval=True,
        write_scope="workflows/generated/, assets/templates/generated/, plus approval-gated project writes",
    )
    result.update(_broker().info())
    result["execution_requires_approval"] = result["approval_mode"] == MODE_ASK
    return result


def _broker() -> ApprovalBroker:
    """Return the approval gate, creating it on first use."""

    global _approval
    if _approval is None:
        _approval = ApprovalBroker(project_root=_project_root, mode=MODE_ASK, timeout_seconds=DEFAULT_TIMEOUT_SECONDS)
    return _approval


register_script_tools(mcp, _broker)


def _files() -> ProjectFiles:
    service = _context()
    return ProjectFiles(service.project_root, log_dir=service.config.log_dir)


def _gate(*, tool: str, risk: str, summary: str, payload: dict[str, Any], allow_session: bool = True) -> CallToolResult | None:
    """Ask the human before a gated tool runs; return a refusal result if denied.

    The answer can only come from the local approval window, so the model cannot
    approve its own request.
    """

    broker = _broker()
    decision = broker.request(tool=tool, risk=risk, summary=summary, payload=payload, allow_session=allow_session)
    if decision.approved:
        return None
    return _structured_result(broker.denial_payload(decision, tool=tool, risk=risk))


def _files_result(operation: Callable[[], dict[str, Any]]) -> CallToolResult:
    try:
        return _structured_result(operation())
    except FileError as exc:
        return _structured_result(exc.payload())
    except Exception as exc:
        return _tool_error_result(exc)


def _context() -> ProjectContextService:
    global _service
    if _service is None:
        if _config_path is None:
            raise RuntimeError("MCP server has not been configured with a project config")
        _service = ProjectContextService(_config_path)
    return _service


def _tool_error(exc: Exception) -> dict[str, Any]:
    return {
        "ok": False,
        "error": str(exc),
        "error_type": type(exc).__name__,
    }


def _tool_error_result(exc: Exception) -> CallToolResult:
    payload = _tool_error(exc)
    return CallToolResult(
        content=[TextContent(type="text", text=json.dumps(payload, ensure_ascii=False, indent=2))],
        structured_content=payload,
        is_error=True,
    )


def _structured_result(payload: dict[str, Any]) -> CallToolResult:
    """Wrap a tool payload and flag `ok: false` outcomes as tool errors.

    Refusals such as an existing target file or a failed validation report carry
    `ok: false` plus a machine readable `code`; flagging them keeps clients that
    only inspect `is_error` from mistaking a rejection for success.
    """

    return CallToolResult(
        content=[TextContent(type="text", text=json.dumps(payload, ensure_ascii=False, indent=2))],
        structured_content=payload,
        is_error=payload.get("ok") is False,
    )


def _image_tool_result(payload: dict[str, Any]) -> CallToolResult:
    image_base64 = payload.get("image_base64")
    metadata = {key: value for key, value in payload.items() if key != "image_base64"}
    if not isinstance(image_base64, str) or not image_base64:
        # Refusals such as an existing target file carry no image; keep the payload
        # instead of replacing it with a misleading "no image" error.
        return _structured_result(metadata)
    return CallToolResult(
        content=[
            TextContent(type="text", text=json.dumps(metadata, ensure_ascii=False, indent=2)),
            ImageContent(type="image", data=image_base64, mime_type=payload.get("image_mime_type", "image/png")),
        ],
        structured_content=metadata,
        is_error=metadata.get("ok") is False,
    )


@mcp.tool()
def list_instances() -> CallToolResult:
    """List configured/discovered available device instances without sending input."""
    try:
        return _structured_result(_context().list_instances())
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def doctor() -> CallToolResult:
    """Check configuration, workflows, OCR dependencies and device paths without running a workflow."""
    try:
        if _config_path is None:
            return _structured_result({"ok": False, "code": "config_not_found"})
        return _structured_result(ProjectContextService.diagnose(_config_path, _project_root))
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def get_run_status(run_id: str | None = None) -> CallToolResult:
    """Read progress/results for a session-owned mcp_run_id; omit ID to list this session's runs. Requires read approval."""
    denied = _gate(tool="get_run_status", risk=RISK_READ, summary=f"查询 MCP 运行状态 {run_id or '本会话全部任务'}",
                   payload={"run_id": run_id})
    if denied is not None:
        return denied
    try:
        return _structured_result(_context().get_run_status(run_id))
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def cancel_run(run_id: str) -> CallToolResult:
    """After approval, stop a session-owned mcp_run_id and its child processes. Does not cancel external runs."""
    denied = _gate(tool="cancel_run", risk=RISK_EXECUTE, summary=f"停止 MCP 任务及子进程 {run_id}", payload={"run_id": run_id})
    if denied is not None:
        return denied
    try:
        return _structured_result(_context().cancel_run(run_id))
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def get_project_guide() -> str:
    """Return concise instructions for generating an oooonmyoji workflow."""

    return PROJECT_GUIDE


@mcp.resource("oooonmyoji://guide")
def project_guide_resource() -> str:
    """Expose the same project guide as a stable MCP resource."""

    return PROJECT_GUIDE


@mcp.tool()
def list_actions() -> CallToolResult:
    """List the available Actions and their input/output schemas."""

    try:
        return _structured_result(_context().list_actions())
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def get_action(action_name: str) -> CallToolResult:
    """Return one Action manifest by its registered name."""

    try:
        return _structured_result(_context().get_action(action_name))
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def list_workflows() -> CallToolResult:
    """List validated workflows with input definitions and node summaries."""

    try:
        return _structured_result(_context().list_workflows())
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def get_workflow(workflow: str) -> CallToolResult:
    """Return one validated workflow JSON by ID or relative path."""

    try:
        return _structured_result(_context().get_workflow(workflow))
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def list_assets() -> CallToolResult:
    """List image and other files below assets/templates."""

    try:
        return _structured_result(_context().list_assets())
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def capture_screen(instance_id: str = "mumu-0") -> CallToolResult:
    """Capture one configured device screen without sending input events.

    The image is returned as an MCP image block. The capture_id can be passed
    to create_template_asset after the model or user chooses an ROI.
    """

    try:
        return _image_tool_result(_context().capture_screen(instance_id))
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def create_template_asset(
    capture_id: str,
    roi: list[int],
    name: str,
    overwrite: bool = False,
) -> CallToolResult:
    """Crop a captured screen by [x, y, width, height] and save a PNG asset."""

    try:
        return _image_tool_result(_context().create_template_asset(capture_id, roi, name, overwrite))
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def select_roi(
    capture_id: str,
    reference_resolution: list[int] | None = None,
    timeout_seconds: int = 600,
) -> CallToolResult:
    """Open the project's visual ROI picker for a cached screenshot.

    This opens a local selection window and waits for the user to confirm a
    rectangle. It does not connect to a device or send device input events.
    """

    try:
        return _structured_result(_context().select_roi(capture_id, reference_resolution, timeout_seconds))
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def validate_workflow(workflow_json: dict[str, Any]) -> CallToolResult:
    """Validate a complete Behavior Tree v4 workflow without saving it."""

    try:
        return _structured_result(_context().validate_workflow(workflow_json))
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def save_workflow_template(
    workflow_json: dict[str, Any],
    name: str,
    description: str | None = None,
    overwrite: bool = False,
) -> CallToolResult:
    """Validate and save a workflow below workflows/generated/."""

    try:
        return _structured_result(_context().save_workflow(workflow_json, name, description, overwrite))
    except Exception as exc:
        return _tool_error_result(exc)


# --------------------------------------------------------------------------
# Approval-gated tools.
#
# These reach beyond the safe read-only scope: they drive the device, read files
# outside the asset catalogue, or modify the project.  Every one of them asks the
# human first through a local window that the model cannot answer; a timeout, a
# closed window or an unavailable display all count as "no".
# --------------------------------------------------------------------------


@mcp.tool()
def run_action(
    action_name: str,
    params: dict[str, Any] | None = None,
    instance_id: str = "mumu-0",
    reference_resolution: list[int] | None = None,
) -> CallToolResult:
    """Execute one Action against one instance after the user approves it.

    Use list_actions / get_action for the parameter schema. Coordinates are in the
    reference resolution (default 1920x1080). OCR-backed Actions (vision.ocr,
    vision.wait_text, vision.wait_any_text) and workflow.run are not available
    here; use run_workflow for whole workflows.
    """

    payload = {
        "action_name": action_name,
        "params": params or {},
        "instance_id": instance_id,
        "reference_resolution": reference_resolution,
    }
    denied = _gate(
        tool="run_action",
        risk=RISK_EXECUTE,
        summary=f"执行 Action {action_name} @ {instance_id}：{summarize_payload(params or {})}",
        payload=payload,
    )
    if denied is not None:
        return denied
    try:
        return _structured_result(
            _context().run_action(
                action_name,
                params,
                instance_id=instance_id,
                reference_resolution=reference_resolution,
            )
        )
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def tap(x: int, y: int, hold_ms: int = 0, instance_id: str = "mumu-0") -> CallToolResult:
    """Tap one point on the device screen after the user approves it."""

    payload = {"x": x, "y": y, "hold_ms": hold_ms, "instance_id": instance_id}
    denied = _gate(
        tool="tap",
        risk=RISK_EXECUTE,
        summary=f"点击 ({x}, {y}){'，按住 ' + str(hold_ms) + 'ms' if hold_ms else ''} @ {instance_id}",
        payload=payload,
    )
    if denied is not None:
        return denied
    try:
        return _structured_result(
            _context().run_action("input.tap", {"x": x, "y": y, "hold_ms": hold_ms}, instance_id=instance_id)
        )
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def swipe(
    x1: int,
    y1: int,
    x2: int,
    y2: int,
    duration_ms: int = 300,
    instance_id: str = "mumu-0",
) -> CallToolResult:
    """Swipe from one point to another after the user approves it."""

    payload = {"x1": x1, "y1": y1, "x2": x2, "y2": y2, "duration_ms": duration_ms, "instance_id": instance_id}
    denied = _gate(
        tool="swipe",
        risk=RISK_EXECUTE,
        summary=f"从 ({x1}, {y1}) 滑动到 ({x2}, {y2})，用时 {duration_ms}ms @ {instance_id}",
        payload=payload,
    )
    if denied is not None:
        return denied
    try:
        return _structured_result(
            _context().run_action(
                "input.swipe",
                {"x1": x1, "y1": y1, "x2": x2, "y2": y2, "duration_ms": duration_ms},
                instance_id=instance_id,
            )
        )
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def press_key(keycode: str, instance_id: str = "mumu-0") -> CallToolResult:
    """Press one device key after the user approves it."""

    payload = {"keycode": keycode, "instance_id": instance_id}
    denied = _gate(
        tool="press_key",
        risk=RISK_EXECUTE,
        summary=f"按键 {keycode} @ {instance_id}",
        payload=payload,
    )
    if denied is not None:
        return denied
    try:
        return _structured_result(_context().run_action("input.key", {"keycode": keycode}, instance_id=instance_id))
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def type_text(text: str, instance_id: str = "mumu-0") -> CallToolResult:
    """Type text into the device after the user approves it."""

    payload = {"text": text, "instance_id": instance_id}
    denied = _gate(
        tool="type_text",
        risk=RISK_EXECUTE,
        summary=f"输入文本 {text!r} @ {instance_id}",
        payload=payload,
    )
    if denied is not None:
        return denied
    try:
        return _structured_result(_context().run_action("input.type_text", {"text": text}, instance_id=instance_id))
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def run_workflow(
    workflow: str,
    instance_id: str = "mumu-0",
    inputs: dict[str, Any] | None = None,
    timeout_seconds: int = 1800,
    wait: bool = True,
) -> CallToolResult:
    """Run an existing workflow end to end after the user approves it.

    This is the only reliable way to verify a generated workflow: it uses the
    project's own CLI (supervisor + worker + OCR pool), writes run records and an
    events file, and returns the failure node, the breadcrumb and the last steps.
    Set wait=false for background execution; use the returned mcp_run_id with
    get_run_status and cancel_run. IDs live only for the current server session.
    """

    payload = {
        "workflow": workflow,
        "instance_id": instance_id,
        "inputs": inputs or {},
        "timeout_seconds": timeout_seconds,
        "wait": wait,
    }
    denied = _gate(
        tool="run_workflow",
        risk=RISK_EXECUTE,
        summary=f"运行工作流 {workflow} @ {instance_id}（最长 {timeout_seconds}s）",
        payload=payload,
    )
    if denied is not None:
        return denied
    try:
        return _structured_result(
            _context().run_workflow(
                workflow,
                instance_id=instance_id,
                inputs=inputs,
                timeout_seconds=timeout_seconds,
                wait=wait,
            )
        )
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def read_project_file(path: str, max_bytes: int = 200000) -> CallToolResult:
    """Read a UTF-8 project file (source, log or run artifact) after approval.

    Paths must stay inside the project root. .git/ and .venv/ are readable but
    never writable.
    """

    denied = _gate(
        tool="read_project_file",
        risk=RISK_READ,
        summary=f"读取项目文件 {path}（最多 {max_bytes} 字节）",
        payload={"path": path, "max_bytes": max_bytes},
    )
    if denied is not None:
        return denied
    return _files_result(lambda: _files().read_text(path, max_bytes=max_bytes))


@mcp.tool()
def list_artifacts(subdir: str | None = None, limit: int = 50) -> CallToolResult:
    """List run artifacts (screenshots, records, events) after approval."""

    denied = _gate(
        tool="list_artifacts",
        risk=RISK_READ,
        summary=f"列出运行产物 artifacts/{subdir or ''}（最多 {limit} 条）",
        payload={"subdir": subdir, "limit": limit},
    )
    if denied is not None:
        return denied
    return _files_result(lambda: _files().list_artifacts(subdir=subdir, limit=limit))


@mcp.tool()
def tail_log(name: str | None = None, lines: int = 200) -> CallToolResult:
    """Read the tail of the newest project log (or a named log) after approval."""

    denied = _gate(
        tool="tail_log",
        risk=RISK_READ,
        summary=f"读取日志 {name or '最新日志'} 末尾 {lines} 行",
        payload={"name": name, "lines": lines},
    )
    if denied is not None:
        return denied
    return _files_result(lambda: _files().tail_log(name=name, lines=lines))


@mcp.tool()
def write_project_file(path: str, content: str, overwrite: bool = False) -> CallToolResult:
    """Write a UTF-8 project file after approval, with an automatic backup.

    .git/, .venv/ and the approval state directory are refused outright; an
    existing file is copied into artifacts/mcp-backups/ before it is replaced.
    """

    payload = {"path": path, "content": content, "overwrite": overwrite}
    denied = _gate(
        tool="write_project_file",
        risk=RISK_WRITE,
        summary=f"写入 {path}（{len(content)} 字符，overwrite={overwrite}）",
        payload=payload,
    )
    if denied is not None:
        return denied
    return _files_result(lambda: _files().write_text(path, content, overwrite=overwrite))


@mcp.tool()
def delete_project_file(path: str) -> CallToolResult:
    """Delete one project file after approval, keeping a backup first."""

    denied = _gate(
        tool="delete_project_file",
        risk=RISK_DELETE,
        summary=f"删除文件 {path}",
        payload={"path": path},
    )
    if denied is not None:
        return denied
    return _files_result(lambda: _files().delete(path))


def _maintenance_result(
    tool: str, risk: str, summary: str, payload: dict[str, Any],
    operation: Callable[[Maintenance], dict[str, Any]], *, image: bool = False,
) -> CallToolResult:
    denied = _gate(tool=tool, risk=risk, summary=summary, payload=payload)
    if denied is not None:
        return denied

    def dispatch() -> dict[str, Any]:
        return operation(Maintenance(_context()))

    if not image:
        return _files_result(dispatch)
    try:
        return _image_tool_result(dispatch())
    except FileError as exc:
        return _structured_result(exc.payload())
    except Exception as exc:
        return _tool_error_result(exc)


@mcp.tool()
def validate_owf(text: str) -> CallToolResult:
    """Validate native .owf text, including graph and runtime semantics."""
    return _files_result(lambda: _context().validate_owf(text))


@mcp.tool()
def save_owf_template(text: str, name: str, overwrite: bool = False) -> CallToolResult:
    """Validate and save native .owf text in the generated workflows directory."""
    return _files_result(lambda: _context().save_workflow(None, name, overwrite=overwrite, owf_text=text))


@mcp.tool()
def edit_workflow_node(
    workflow: str, node_id: str, changes: dict[str, Any], revision: str | None = None,
) -> CallToolResult:
    """Preview a validated node edit; pass the revision to save. Params merge by key."""
    return _maintenance_result(
        "edit_workflow_node", RISK_WRITE if revision is not None else RISK_READ,
        f"{'保存' if revision is not None else '预览'}工作流 {workflow} 的节点 {node_id}",
        {"workflow": workflow, "node_id": node_id, "changes": changes, "revision": revision},
        lambda maintenance: maintenance.edit_workflow(workflow, node_id, changes, revision),
    )


@mcp.tool()
def get_workflow_history(workflow: str, version: str | None = None) -> CallToolResult:
    """List workflow versions or read one desktop-compatible snapshot."""
    return _maintenance_result(
        "get_workflow_history", RISK_READ, f"读取工作流 {workflow} 的版本历史",
        {"workflow": workflow, "version": version}, lambda maintenance: maintenance.workflow_history(workflow, version),
    )


@mcp.tool()
def list_run_history(limit: int = 20, workflow: str | None = None, instance_id: str | None = None) -> CallToolResult:
    """List persisted runs from all clients using this project's artifact directory."""
    return _maintenance_result(
        "list_run_history", RISK_READ, "查询项目运行历史",
        {"limit": limit, "workflow": workflow, "instance_id": instance_id},
        lambda maintenance: maintenance.list_runs(limit, workflow, instance_id),
    )


@mcp.tool()
def get_run_details(run_id: str, node_id: str | None = None, include_image: bool = True) -> CallToolResult:
    """Read a persistent run ID, matching steps and overlays, and its final screenshot if available."""
    return _maintenance_result(
        "get_run_details", RISK_READ, f"读取运行 {run_id} 的诊断数据",
        {"run_id": run_id, "node_id": node_id, "include_image": include_image},
        lambda maintenance: maintenance.run_details(run_id, node_id, include_image), image=True,
    )


@mcp.tool()
def read_project_image(path: str) -> CallToolResult:
    """Return a project PNG or JPEG (up to 16 MiB), including saved step screenshots."""
    return _maintenance_result(
        "read_project_image", RISK_READ, f"读取项目图片 {path}", {"path": path},
        lambda maintenance: {"ok": True, **image_payload(maintenance.files.resolve(path))}, image=True,
    )


@mcp.tool()
def get_live_workflow_frame(instance_id: str = "mumu-0") -> CallToolResult:
    """Request and read a recent runtime frame with node, OCR, matching and click overlays."""
    return _maintenance_result(
        "get_live_workflow_frame", RISK_READ, f"读取实例 {instance_id} 的运行画面", {"instance_id": instance_id},
        lambda maintenance: maintenance.live_frame(instance_id), image=True,
    )


@mcp.tool()
def start_workflow_test(
    workflow: str, node_ids: list[str], instance_id: str = "mumu-0",
    images: list[str] | None = None, parameter_overrides: dict[str, dict[str, Any]] | None = None,
    inputs: dict[str, Any] | None = None, rounds: int = 1, single_step: bool = False,
    breakpoints: list[str] | None = None, timeout_seconds: int = 300, text: str | None = None,
    variables: dict[str, Any] | None = None, outputs: dict[str, Any] | None = None,
    expectations: list[dict[str, Any]] | None = None,
) -> CallToolResult:
    """Start the node test bench. Images select offline vision-only mode; otherwise use a live instance."""
    request: dict[str, Any] = {
        "nodeIds": node_ids, "instanceId": instance_id, "images": images or [],
        "mode": "offline" if images else "live", "parameterOverrides": parameter_overrides or {},
        "inputs": inputs or {}, "rounds": rounds, "singleStep": single_step, "breakpoints": breakpoints or [],
        "variables": variables or {}, "outputs": outputs or {}, "expectations": expectations or [],
    }

    def start(maintenance: Maintenance) -> dict[str, Any]:
        if not 1 <= rounds <= 100 or (images and (len(images) > 100 or rounds * len(images) > 1000)):
            raise FileError("invalid_rounds", "use 1–100 rounds, at most 100 images and 1000 image rounds")
        files = [maintenance.files.resolve(path) for path in images or []]
        for path in files:
            if not path.is_file() or path.stat().st_size > 16 * 1024 * 1024:
                raise FileError("invalid_image", f"missing or oversized image: {path.name}")
        request["images"] = [str(path) for path in files]
        if text is None:
            path = maintenance.service.loader.path_for(workflow)
            with path.open("rb") as stream:
                source = stream.read(512 * 1024 + 1).decode("utf-8")
        else:
            source = text
        if not source.strip() or len(source.encode("utf-8")) > 512 * 1024:
            raise FileError("invalid_workflow", "workflow text must be non-empty and at most 512 KiB")
        request["text"] = source
        return _tests.start(maintenance.config.config_path, maintenance.service.project_root, request, timeout_seconds)

    return _maintenance_result(
        "start_workflow_test", RISK_READ if images else RISK_EXECUTE,
        f"{'离线视觉' if images else '设备'}测试 {workflow} 的 {len(node_ids)} 个指定节点",
        {"workflow": workflow, **request, "timeout_seconds": timeout_seconds, "text": text}, start,
    )


@mcp.tool()
def get_workflow_test_status(test_id: str, after: int = 0) -> CallToolResult:
    """Poll a test and read recent events after a cursor, plus its report path when finished."""
    denied = _gate(tool="get_workflow_test_status", risk=RISK_READ, summary=f"查看节点测试 {test_id}",
                   payload={"test_id": test_id, "after": after})
    return denied if denied is not None else _files_result(lambda: _tests.status(test_id, after))


@mcp.tool()
def control_workflow_test(test_id: str, command: str) -> CallToolResult:
    """Send pause, step, continue or stop to a node test in the current session."""
    denied = _gate(tool="control_workflow_test", risk=RISK_EXECUTE, summary=f"控制节点测试 {test_id}: {command}",
                   payload={"test_id": test_id, "command": command})
    return denied if denied is not None else _files_result(lambda: _tests.command(test_id, command))


@mcp.tool()
def get_supervisor_status() -> CallToolResult:
    """Inspect the CLI supervisor for the configured project."""
    return _maintenance_result(
        "get_supervisor_status", RISK_READ, "查看 CLI 监督器状态", {},
        lambda maintenance: maintenance.supervisor_status(),
    )


@mcp.tool()
def cancel_supervised_run(run_id: str) -> CallToolResult:
    """Cancel a persistent run ID owned by the matching, running CLI supervisor."""
    return _maintenance_result(
        "cancel_supervised_run", RISK_EXECUTE, f"停止监督器运行 {run_id}", {"run_id": run_id},
        lambda maintenance: maintenance.cancel_supervised_run(run_id),
    )


@mcp.tool()
def list_schedules() -> CallToolResult:
    """List configured tasks, saved scheduler state and supervisor status."""
    return _maintenance_result(
        "list_schedules", RISK_READ, "查看项目调度任务", {}, lambda maintenance: maintenance.schedules(),
    )


@mcp.tool()
def edit_schedule(task_id: str, task: dict[str, Any] | None = None, revision: str | None = None) -> CallToolResult:
    """Preview or apply a scheduled task upsert. Use null task to preview removal, then pass revision to apply."""
    risk = RISK_READ if revision is None else RISK_DELETE if task is None else RISK_WRITE
    return _maintenance_result(
        "edit_schedule", risk, f"{'保存' if revision else '预览'}调度任务 {task_id}",
        {"task_id": task_id, "task": task, "revision": revision},
        lambda maintenance: maintenance.edit_schedule(task_id, task, revision),
    )


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--config",
        type=Path,
        default=None,
        help="Optional project configuration JSON path.",
    )
    parser.add_argument(
        "--project-root",
        type=Path,
        default=None,
        help="Optional project root; defaults to the repository root.",
    )
    parser.add_argument(
        "--approval",
        choices=MODES,
        default=MODE_ASK,
        help="How gated tools get approval: ask (default), deny (refuse all), allow (trusted local use).",
    )
    parser.add_argument(
        "--approval-channel",
        choices=CHANNELS,
        default=CHANNEL_AUTO,
        help="Where 'ask' is answered: auto (desktop window when it is running, else the standalone window), desktop, window.",
    )
    parser.add_argument(
        "--approval-timeout",
        type=float,
        default=DEFAULT_TIMEOUT_SECONDS,
        help=f"Seconds to wait for a human answer before denying (default {DEFAULT_TIMEOUT_SECONDS:.0f}).",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    """Start the server over stdio.

    MCP hosts launch this module as a child process and own stdin/stdout.
    Do not print application logs to stdout because stdout is the protocol
    channel.
    """

    global _approval, _config_path, _project_root, _service
    args = _parse_args(argv)
    _project_root = (args.project_root or PROJECT_ROOT).resolve()
    _config_path = (
        args.config.resolve()
        if args.config is not None
        else next(
            (
                candidate.resolve()
                for candidate in (
                    _project_root / "config" / "config.json",
                    _project_root / "config" / "config.example.json",
                )
                if candidate.is_file()
            ),
            None,
        )
    )
    _service = None
    _approval = ApprovalBroker(
        project_root=_project_root,
        mode=args.approval,
        channel=args.approval_channel,
        timeout_seconds=max(5.0, float(args.approval_timeout)),
    )
    try:
        mcp.run()
    finally:
        if _service is not None:
            _service.runs.close()
        _tests.close()


if __name__ == "__main__":
    main()
