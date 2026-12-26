"""Graph-specific execution and step recovery. Never imported for Python jobs."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Callable

from ..actions import ActionStatus, build_action_registry
from ..config.model import AppConfig, JobConfig
from ..exceptions import WorkflowError
from ..runtime.context import TaskContextImpl
from .engine import WorkflowEngine, WorkflowResult
from .loader import WorkflowLoader
from .model import WorkflowSpec


class WorkflowRuntime:
    def __init__(self, config: AppConfig) -> None:
        self.registry = build_action_registry(config.action_dir)
        self.loader = WorkflowLoader(config.workflow_dir, self.registry, project_root=config.root_dir)

    def prepare(self, job: JobConfig) -> tuple[WorkflowSpec, dict[str, Any]]:
        spec = self.loader.load(job.workflow)
        values = self.loader.normalize_inputs(spec, job.inputs)
        self.loader.validate_input_paths(spec, values)
        return spec, values

    def execute(
        self,
        spec: WorkflowSpec,
        inputs: dict[str, Any],
        context: TaskContextImpl,
        on_step: Callable[..., None],
        on_start: Callable[..., None],
    ) -> WorkflowResult:
        stack = [spec.workflow_id]

        def run_subworkflow(reference: str, values: dict[str, Any]) -> tuple[str, Any, str | None, str | None]:
            child = self.loader.load(reference.replace("\\", "/"))
            if child.workflow_id in stack:
                raise WorkflowError(f"recursive subworkflow call: {child.workflow_id}")
            if len(stack) >= 4:
                raise WorkflowError("subworkflow nesting exceeds the limit (4)")
            normalized = self.loader.normalize_inputs(child, values, declared_only=True)
            stack.append(child.workflow_id)
            try:
                result = run(child, normalized)
                return result.status.value, result.output, result.error, result.error_category
            finally:
                stack.pop()

        def run(workflow: WorkflowSpec, values: dict[str, Any]) -> WorkflowResult:
            return WorkflowEngine(
                workflow, self.registry, context, values,
                on_step=on_step, on_step_start=on_start,
                cancel_event=context.cancel_event, workflow_path=tuple(stack),
            ).run()

        context.subworkflow_runner = run_subworkflow
        try:
            return run(spec, inputs)
        finally:
            context.subworkflow_runner = None


def _step_identity(event: dict[str, Any]) -> tuple[tuple[str, ...], str, int, float]:
    path = event.get("workflow_path")
    workflow_path = tuple(str(item) for item in path) if isinstance(path, list) else ()
    return (
        workflow_path,
        str(event.get("step_id") or ""),
        int(event.get("execution_index") or 0),
        float(event.get("started_at") or 0.0),
    )


def _nested_branch_recovery_events(
    history: list[dict[str, Any]],
    parent_event: dict[str, Any],
) -> list[dict[str, Any]]:
    """Reclassify failed descendants when a workflow.run branch is recovered."""

    if parent_event.get("status") != "branch_miss" or parent_event.get("action") != "workflow.run":
        return []
    parent_path_value = parent_event.get("workflow_path")
    if not isinstance(parent_path_value, list):
        return []
    parent_path = tuple(str(item) for item in parent_path_value)
    parent_started = float(parent_event.get("started_at") or 0.0)
    parent_duration = max(0.0, float(parent_event.get("duration_ms") or 0.0)) / 1000.0
    parent_finished = parent_started + parent_duration + 0.001

    reference_id = ""
    output = parent_event.get("output")
    if isinstance(output, dict):
        reference = output.get("workflow")
        if isinstance(reference, str) and reference.strip():
            reference_id = Path(reference.replace("\\", "/")).stem

    latest: dict[tuple[tuple[str, ...], str, int, float], dict[str, Any]] = {}
    order: list[tuple[tuple[str, ...], str, int, float]] = []
    for event in history:
        path_value = event.get("workflow_path")
        if not isinstance(path_value, list):
            continue
        path = tuple(str(item) for item in path_value)
        if len(path) <= len(parent_path) or path[: len(parent_path)] != parent_path:
            continue
        if reference_id and path[len(parent_path)] != reference_id:
            continue
        started_at = float(event.get("started_at") or 0.0)
        if started_at < parent_started or started_at > parent_finished:
            continue
        identity = _step_identity(event)
        if identity not in latest:
            order.append(identity)
        latest[identity] = event

    recovered: list[dict[str, Any]] = []
    for identity in order:
        event = latest[identity]
        if event.get("status") != ActionStatus.FAILED.value:
            continue
        replacement = dict(event)
        replacement["status"] = "branch_miss"
        replacement["original_status"] = ActionStatus.FAILED.value
        replacement["recovered_by"] = parent_event.get("recovered_by")
        if parent_event.get("recovered_by_name"):
            replacement["recovered_by_name"] = parent_event.get("recovered_by_name")
        replacement["recovered_via"] = parent_event.get("step_id")
        recovered.append(replacement)
    return recovered


def _failed_path_key(event: dict[str, Any]) -> tuple[str, ...]:
    """失败事件的定位路径；没有路径的事件不参与失败定位。"""

    for field in ("node_path", "error_path"):
        value = event.get(field)
        if isinstance(value, (list, tuple)) and value:
            return tuple(str(item) for item in value)
    return ()


def _step_finished_at(event: dict[str, Any]) -> float:
    """一步结束的时刻（开始时间 + 耗时）；没有时间信息时返回 0。"""

    try:
        return float(event.get("started_at") or 0.0) + float(event.get("duration_ms") or 0.0) / 1000.0
    except (TypeError, ValueError):
        return 0.0


def _failed_node_event(history: list[dict[str, Any]]) -> dict[str, Any] | None:
    """最深的一条「真的失败」的步骤事件：被回收的 branch_miss 不算。

    节点一多，光看 `current_step` 只能知道最后停在哪个节点；而容器节点（sequence /
    selector）在子节点失败后自己也会记一条失败，错误文本往往很泛。这里按定位路径
    取最深的那条：最深 = 离真正出错的叶子最近。

    选择器回收失败时是**事后**改写历史事件，被回收的那条 `failed` 仍留在历史里
    （只是多了一条 `branch_miss` 副本），所以只按深度会选中已经不成立的旧记录。
    因此先锁定「最后一次执行」——历史里结束最晚的那条事件所属的这一次——只在这一次
    里比较深度。工作流级重试会重跑，旧尝试的失败不会盖过最终结果。
    """

    valid: list[dict[str, Any]] = []
    for event in history:
        # 被回收的失败（branch_miss / recovered_by）只是「这一支没命中」，不算失败位置。
        if event.get("status") == "branch_miss":
            continue
        if event.get("recovered_by") or event.get("recovered_via"):
            continue
        if event.get("original_status"):
            continue
        if not (event.get("error_breadcrumb") or event.get("breadcrumb")):
            continue
        valid.append(event)
    if not valid:
        return None
    final_start = max((float(event.get("started_at") or 0.0) for event in valid), default=0.0)
    best: dict[str, Any] | None = None
    best_depth = -1
    for event in valid:
        # 只认最后一次执行的事件：开始时间不早于「最后开始的那一刻」。
        if float(event.get("started_at") or 0.0) < final_start:
            continue
        if event.get("status") != ActionStatus.FAILED.value:
            continue
        depth = len(_failed_path_key(event))
        if depth > best_depth:
            best = event
            best_depth = depth
    if best is not None:
        return best
    # 最后一次执行里没有失败事件（例如只有 branch_miss 被回收）：退回整段历史里最深的那条。
    candidates = [event for event in valid if event.get("status") == ActionStatus.FAILED.value]
    if not candidates:
        return None
    return max(candidates, key=lambda event: (len(_failed_path_key(event)), _step_finished_at(event)))
