"""Graph-only scheduling retained outside the standalone Python distribution."""

from __future__ import annotations

import queue
import threading
import time
import uuid
from pathlib import Path
from typing import TYPE_CHECKING, Any

from ..config.model import AppConfig, JobConfig
from ..runtime.group import GroupPolicy, _Group
from ..runtime.group_wait import GroupWaiter
from ..runtime.records import RunStatus
from ..runtime.supervisor import Supervisor as ScriptSupervisor
from .runner import workflow_worker

if TYPE_CHECKING:
    from .loader import WorkflowLoader
    from .model import WorkflowNode, WorkflowSpec


class Supervisor(ScriptSupervisor):
    worker_target = staticmethod(workflow_worker)

    def __init__(self, config: AppConfig) -> None:
        self._workflow_loader: WorkflowLoader | None = None
        super().__init__(config)

    def _create_group_waiter(self) -> GroupWaiter:
        waiter = super()._create_group_waiter()
        waiter.retry_failed_run = lambda group, run_id, record: self._retry_failed_group_run(group, run_id, record)
        return waiter

    def load_workflow(self, workflow: str) -> WorkflowSpec:
        """Load a workflow in the supervisor process for orchestration decisions."""

        if self._workflow_loader is None:
            from ..actions import build_action_registry
            registry = build_action_registry(self.config.action_dir)
            from .loader import WorkflowLoader
            self._workflow_loader = WorkflowLoader(
                self.config.workflow_dir,
                registry,
                project_root=self.config.root_dir,
            )
        return self._workflow_loader.load(workflow)

    @staticmethod
    def _instance_parallel_node(workflow: WorkflowSpec) -> WorkflowNode | None:
        node_map = workflow.node_map
        root = node_map.get(workflow.root)
        if root is None or len(root.children) != 1:
            return None
        child = node_map.get(root.children[0])
        return child if child is not None and child.type == "instance_parallel" else None

    def run(self, job_id: str, *, wait: bool = True, events_file: str | None = None) -> str:
        self.start()
        self.check_workers()
        job = self.config.job(job_id)
        workflow_spec = self.load_workflow(job.workflow)
        orchestration_node = self._instance_parallel_node(workflow_spec)
        if orchestration_node is not None:
            normalized = self._workflow_loader.normalize_inputs(workflow_spec, dict(job.inputs)) if self._workflow_loader else dict(job.inputs)
            return self._run_instance_parallel(workflow_spec, orchestration_node, normalized, wait=wait, events_file=events_file)
        with self._group_lock:
            worker = self.workers.get(job.instance)
            if worker is None:
                raise RuntimeError(f"instance is disabled or not started: {job.instance}")
            if any(instance_id == job.instance for instance_id in self._runs.values()):
                raise RuntimeError(f"instance already has a queued or running task: {job.instance}")
            run_id = f"{job_id}-{uuid.uuid4().hex[:12]}"
            worker.command_queue.put({"type": "run", "job_id": job_id, "job": job, "run_id": run_id, "events_file": events_file})
            self._runs[run_id] = job.instance
        if wait:
            self.wait_for(run_id)
        return run_id

    def run_workflow(
        self,
        workflow: str,
        instance_id: str,
        inputs: dict[str, Any] | None = None,
        *,
        wait: bool = True,
        events_file: str | None = None,
    ) -> str:
        """Run one workflow directly without registering a config task."""

        self.start()
        self.check_workers()
        workflow_spec = self.load_workflow(workflow)
        orchestration_node = self._instance_parallel_node(workflow_spec)
        if orchestration_node is not None:
            normalized = self._workflow_loader.normalize_inputs(workflow_spec, dict(inputs or {})) if self._workflow_loader else dict(inputs or {})
            return self._run_instance_parallel(workflow_spec, orchestration_node, normalized, wait=wait, events_file=events_file)
        return self._queue_workflow_run(workflow, instance_id, inputs, events_file=events_file, wait=wait)

    def _queue_workflow_run(
        self,
        workflow: str,
        instance_id: str,
        inputs: dict[str, Any] | None = None,
        *,
        events_file: str | None = None,
        wait: bool = True,
    ) -> str:
        try:
            instance = self.config.instance(instance_id)
        except StopIteration as exc:
            raise RuntimeError(f"instance does not exist: {instance_id}") from exc
        if inputs is not None and not isinstance(inputs, dict):
            raise ValueError("workflow inputs must be a JSON object")

        job_id = f"workflow-{uuid.uuid4().hex[:12]}"
        job = JobConfig(
            id=job_id,
            workflow=workflow,
            instance=instance.id,
            inputs=dict(inputs or {}),
            schedule={"type": "manual"},
            enabled=True,
            retry_enabled=False,
        )
        with self._group_lock:
            worker = self.workers.get(instance_id)
            if worker is None:
                raise RuntimeError(f"instance is disabled or not started: {instance_id}")
            if any(active_instance == instance_id for active_instance in self._runs.values()):
                raise RuntimeError(f"instance already has a queued or running task: {instance_id}")
            run_id = f"{job_id}-{uuid.uuid4().hex[:12]}"
            worker.command_queue.put({"type": "run", "job_id": job_id, "job": job, "run_id": run_id, "events_file": events_file})
            self._runs[run_id] = instance_id
        if wait:
            self.wait_for(run_id)
        return run_id

    def _retry_failed_group_run(self, group: _Group, run_id: str, record: dict[str, Any]) -> bool:
        """Retry only the failed instance run, retaining each prior attempt in the group record."""

        if record.get("status") == RunStatus.INTERRUPTED.value:
            self.check_workers()
        with self._group_lock:
            entry = next((item for item in group.entries if item.get("run_id") == run_id), None)
            if entry is None or group.finished or group.cancel_requested or run_id in group.manually_cancelled:
                return False
            attempt = int(entry.get("attempt", 1))
            max_attempts = int(entry.get("max_attempts", 1))
            if attempt >= max_attempts:
                return False
            instance_id = str(entry["instance"])
            workflow = str(entry["workflow"])
            child_inputs = dict(entry.get("inputs") or {})
            delay_seconds = float(entry.get("retry_delay_seconds", 0.0))
            base_events_file = str(entry.get("base_events_file") or entry.get("events_file") or "")

        if delay_seconds > 0:
            time.sleep(delay_seconds)

        with self._group_lock:
            if group.finished or group.cancel_requested or run_id in group.manually_cancelled or entry.get("run_id") != run_id:
                return False
            try:
                worker = self.workers.get(instance_id)
                if worker is None:
                    return False
                self.config.instance(instance_id)
            except (StopIteration, KeyError):
                return False
            active_run_ids = [active_id for active_id, active_instance in self._runs.items() if active_instance == instance_id and active_id != run_id]
            if active_run_ids:
                self.logger.emit("group.retry.skipped", group_id=group.group_id, run_id=run_id, instance_id=instance_id, reason="instance_busy")
                return False

            next_attempt = attempt + 1
            job_id = f"workflow-{uuid.uuid4().hex[:12]}"
            job = JobConfig(
                id=job_id,
                workflow=workflow,
                instance=instance_id,
                inputs=child_inputs,
                schedule={"type": "manual"},
                enabled=True,
                retry_enabled=False,
            )
            new_run_id = f"{job_id}-{uuid.uuid4().hex[:12]}"
            if base_events_file:
                event_path = Path(base_events_file)
                events_file = str(event_path.with_name(f"{event_path.stem}-attempt-{next_attempt}{event_path.suffix}"))
            else:
                events_file = None
            try:
                worker.command_queue.put({"type": "run", "job_id": job_id, "job": job, "run_id": new_run_id, "events_file": events_file})
            except (OSError, ValueError, EOFError, queue.Full) as exc:
                self.logger.emit("group.retry.failed_to_queue", group_id=group.group_id, run_id=run_id, instance_id=instance_id, error=str(exc))
                return False

            history = entry.setdefault("attempt_history", [])
            prior_attempt = {key: record.get(key) for key in (
                "run_id", "status", "error", "error_category", "failed_node_id", "failed_node_breadcrumb",
                "started_at", "finished_at", "duration_ms",
            ) if key in record}
            prior_attempt["attempt"] = attempt
            history.append(prior_attempt)
            group.records[run_id] = record
            index = group.run_ids.index(run_id)
            group.run_ids[index] = new_run_id
            entry["run_id"] = new_run_id
            entry["attempt"] = next_attempt
            entry["status"] = RunStatus.QUEUED.value
            entry["events_file"] = events_file
            self._runs.pop(run_id, None)
            self._run_groups.pop(run_id, None)
            self._runs[new_run_id] = instance_id
            self._run_groups[new_run_id] = group.group_id
            self.logger.emit(
                "group.retry.queued",
                group_id=group.group_id,
                previous_run_id=run_id,
                run_id=new_run_id,
                instance_id=instance_id,
                attempt=next_attempt,
                max_attempts=max_attempts,
            )
            self._persist_group(group)
            return True

    def _run_instance_parallel(
        self,
        workflow: WorkflowSpec,
        node: WorkflowNode,
        inputs: dict[str, Any],
        *,
        wait: bool,
        events_file: str | None,
    ) -> str:
        if not node.runs:
            raise RuntimeError(f"instance_parallel node has no runs: {node.id}")
        instances = [run.instance for run in node.runs]
        if len(instances) != len(set(instances)):
            raise RuntimeError("instance_parallel contains duplicate instances")
        with self._group_lock:
            # Keep validation, snapshot resolution, and enqueue atomic so a
            # competing submission cannot reserve one child midway through a group.
            for instance_id in instances:
                try:
                    self.config.instance(instance_id)
                except StopIteration as exc:
                    raise RuntimeError(f"instance does not exist: {instance_id}") from exc
                if instance_id not in self.workers:
                    raise RuntimeError(f"instance is disabled or not started: {instance_id}")
                if any(active_instance == instance_id for active_instance in self._runs.values()):
                    raise RuntimeError(f"instance already has a queued or running task: {instance_id}")

            from .resolver import ReferenceResolver
            resolver = ReferenceResolver(inputs, {})
            group_id = f"group-{int(time.time() * 1000)}-{uuid.uuid4().hex[:8]}"
            entries: list[dict[str, Any]] = []
            child_ids: list[str] = []
            child_inputs: list[dict[str, Any]] = []
            for run in node.runs:
                resolved_inputs = resolver.value(run.inputs)
                if not isinstance(resolved_inputs, dict):
                    raise ValueError(f"inputs for instance_parallel run {run.instance} must resolve to an object")
                child_workflow = self.load_workflow(run.workflow)
                child_inputs.append(
                    self._workflow_loader.normalize_inputs(child_workflow, resolved_inputs, declared_only=True)
                    if self._workflow_loader is not None
                    else resolved_inputs
                )
            for run, resolved_inputs in zip(node.runs, child_inputs):
                child_id = self._queue_workflow_run(
                    run.workflow,
                    run.instance,
                    resolved_inputs,
                    events_file=self._group_events_file(group_id, run.instance, events_file),
                    wait=False,
                )
                child_ids.append(child_id)
                entries.append({
                    "run_id": child_id,
                    "instance": run.instance,
                    "workflow": run.workflow,
                    "inputs": resolved_inputs,
                    "events_file": self._group_events_file(group_id, run.instance, events_file),
                    "base_events_file": self._group_events_file(group_id, run.instance, events_file),
                    "attempt": 1,
                    "max_attempts": run.attempts,
                    "retry_delay_seconds": run.delay_seconds,
                    "attempt_history": [],
                    "status": RunStatus.QUEUED.value,
                })

            metadata = {
                "workflow_id": workflow.workflow_id, "workflow_file": str(workflow.path),
                "workflow_file_hash": workflow.file_hash, "node_id": node.id,
            }
            policy = GroupPolicy(wait_for=node.wait_for, cancel_on_failure=node.cancel_on_failure)
            group = _Group(group_id, metadata, policy, child_ids, entries, {}, threading.Event())
            self._groups[group_id] = group
            for child_id in child_ids:
                self._run_groups[child_id] = group_id
        return self._await_group(group, wait=wait, timeout=workflow.timeout_seconds)
