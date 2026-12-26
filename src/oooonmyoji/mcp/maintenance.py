"""Workflow maintenance and runtime inspection for the MCP tools."""

from __future__ import annotations

import base64
import hashlib
import json
import re
import time
from dataclasses import asdict
from difflib import unified_diff
from pathlib import Path
from typing import Any
from uuid import uuid4

from ..config.loader import load_config, parse_config
from ..devices.lock import InstanceLock, InstanceLockError
from ..naming import safe_name
from ..runtime.artifact_paths import run_artifact_dir
from ..runtime.control import send_control
from ..runtime.live_view import MCP_REQUEST_FILENAME, build_overlay
from ..runtime.records import AtomicJsonStore
from ..workflows.dsl import emit_document, parse_document
from .files import FileError, ProjectFiles
from .service import ProjectContextService

_RECORD_ID = re.compile(r"[\w.-]{1,240}")
_VERSION_ID = re.compile(r"\d{13,}-[a-f0-9-]{36}")
_IMAGE_LIMIT = 16 * 1024 * 1024


def image_payload(path: Path) -> dict[str, Any]:
    with path.open("rb") as stream:
        data = stream.read(_IMAGE_LIMIT + 1)
    if len(data) > _IMAGE_LIMIT:
        raise FileError("image_too_large", "image exceeds 16 MiB")
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        mime = "image/png"
    elif data.startswith(b"\xff\xd8\xff"):
        mime = "image/jpeg"
    else:
        raise FileError("unsupported_image", "expected a PNG or JPEG image")
    return {"image_base64": base64.b64encode(data).decode("ascii"), "image_mime_type": mime}


def _revision(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


class Maintenance:
    def __init__(self, service: ProjectContextService) -> None:
        self.service = service
        self.config = service.config
        self.files = ProjectFiles(service.project_root, log_dir=self.config.log_dir)

    def _save(self, path: Path, before: bytes, after: str, revision: str | None) -> dict[str, Any]:
        current = _revision(before)
        if revision is not None and revision != current:
            raise FileError("file_changed", "file changed since preview")
        diff = "\n".join(unified_diff(before.decode("utf-8").splitlines(), after.splitlines(),
                                      fromfile="before", tofile="after", lineterm=""))
        if revision is None or before == after.encode():
            return {"ok": True, "saved": False, "revision": current, "diff": diff}
        lock_dir = self.files.resolve("artifacts/mcp-locks")
        key = _revision(str(path).lower().encode())
        try:
            with InstanceLock(lock_dir, key):
                return self.files.write_text(str(path), after, overwrite=True, expected=before)
        except InstanceLockError as exc:
            raise FileError("file_busy", "another MCP write is in progress") from exc

    def edit_workflow(self, workflow: str, node_id: str, changes: dict[str, Any],
                      revision: str | None) -> dict[str, Any]:
        path = self.service.loader.path_for(workflow)
        before = path.read_bytes()
        document = parse_document(before.decode("utf-8"), path=path.name)
        node = next((item for item in document["nodes"] if item["id"] == node_id), None)
        if node is None:
            raise FileError("node_not_found", f"unknown node: {node_id}")
        allowed = {"name", "params"}
        if not changes or changes.keys() - allowed:
            raise FileError("invalid_changes", "changes must contain name and/or params")
        old_node = dict(node)
        if "name" in changes:
            if not isinstance(changes["name"], str):
                raise FileError("invalid_changes", "name must be a string")
            node["name"] = changes["name"]
        if "params" in changes:
            if not isinstance(changes["params"], dict):
                raise FileError("invalid_changes", "params must be an object")
            node["params"] = {**node.get("params", {}), **changes["params"]}
        if node == old_node:
            return self._save(path, before, before.decode("utf-8"), revision)
        after = emit_document(document)
        validation = self.service.validate_owf(after, path=path)
        if not validation["ok"]:
            return validation
        if b"\r\n" in before:
            after = after.replace("\n", "\r\n")
        result = self._save(path, before, after, revision)
        if result.get("saved"):
            try:
                at = time.time_ns() // 1_000_000
                version = f"{at}-{uuid4()}"
                AtomicJsonStore(self._history_directory(path) / f"{version}.json").write(
                    {"id": version, "at": at, "bytes": len(before), "text": before.decode("utf-8")},
                )
            except OSError as exc:
                result["history_warning"] = str(exc)
        return result

    def _history_directory(self, path: Path) -> Path:
        key = _revision(str(path.relative_to(self.service.project_root)).lower().encode())
        return self.files.resolve(f"artifacts/workflow-history/{key}")

    def workflow_history(self, workflow: str, version: str | None) -> dict[str, Any]:
        path = self.service.loader.path_for(workflow)
        directory = self._history_directory(path)
        if version is not None and not _VERSION_ID.fullmatch(version):
            raise FileError("invalid_version", "invalid workflow version ID")
        sources = [directory / f"{version}.json"] if version else sorted(directory.glob("*.json"), reverse=True)
        versions = []
        for source in sources:
            if not _VERSION_ID.fullmatch(source.stem):
                continue
            item = AtomicJsonStore(self.files.resolve(source)).read(default=None)
            if not isinstance(item, dict) or item.get("id") != source.stem or not isinstance(item.get("text"), str):
                continue
            if version:
                return {"ok": True, "version": item}
            versions.append({key: item.get(key) for key in ("id", "at", "bytes")})
        if version:
            raise FileError("version_not_found", f"workflow version does not exist: {version}")
        relative = path.relative_to(self.service.project_root)
        return {"ok": True, "path": relative.as_posix(), "versions": versions}

    def _record(self, path: Path) -> dict[str, Any] | None:
        directory = (self.config.artifact_dir / "runs").resolve()
        resolved = path.resolve()
        if resolved.parent != directory:
            return None
        item = AtomicJsonStore(resolved).read(default=None)
        return item if isinstance(item, dict) else None

    def list_runs(self, limit: int, workflow: str | None, instance_id: str | None) -> dict[str, Any]:
        runs = []
        for path in (self.config.artifact_dir / "runs").glob("*.json"):
            item = self._record(path)
            if not item or (workflow and item.get("workflow_id") != workflow) or (instance_id and item.get("instance_id") != instance_id):
                continue
            fields = ("status", "workflow_id", "instance_id", "created_at", "started_at", "finished_at", "failed_node_id")
            runs.append({"run_id": path.stem, **{key: item.get(key) for key in fields}})
        runs.sort(key=lambda row: (row["started_at"] or row["created_at"] or "", row["run_id"]), reverse=True)
        return {"ok": True, "runs": runs[:max(1, min(limit, 100))]}

    def run_details(self, run_id: str, node_id: str | None, include_image: bool) -> dict[str, Any]:
        if not _RECORD_ID.fullmatch(run_id) or run_id in {".", ".."}:
            raise FileError("invalid_run_id", "invalid persistent run ID")
        root = self.config.artifact_dir.resolve()
        item = self._record(root / "runs" / f"{run_id}.json")
        if not item:
            raise FileError("run_not_found", f"run does not exist: {run_id}")
        raw_history = item.pop("step_history", [])
        history = raw_history if isinstance(raw_history, list) else []
        selected = node_id or item.get("failed_node_id")
        steps = [step for step in history if isinstance(step, dict) and (not selected or step.get("step_id") == selected)]
        last_steps = steps[-10:]
        result = {"ok": True, "record": item, "node_id": selected, "steps": last_steps,
                  "overlays": [build_overlay(step) for step in last_steps]}
        if not include_image or not isinstance(item.get("instance_id"), str):
            return result
        folder = run_artifact_dir(root, item["instance_id"], run_id).resolve()
        if not folder.is_relative_to(root):
            raise FileError("path_outside_artifacts", "run output is outside the configured artifact directory")
        step_images = [
            Path(step["debug_screenshot"]) for step in reversed(last_steps)
            if isinstance(step.get("debug_screenshot"), str)
        ]
        for candidate in (*step_images, folder / "failure-last-frame.png", folder / "last-frame.png",
                          root / run_id / "failure-last-frame.png", root / run_id / "last-frame.png"):
            if not candidate.is_absolute():
                candidate = self.service.project_root / candidate
            image = candidate.resolve()
            if image.is_relative_to(root) and image.is_file():
                return {**result, **image_payload(image), "image_path": image.relative_to(root).as_posix()}
        return result

    def live_frame(self, instance_id: str) -> dict[str, Any]:
        root = (self.config.artifact_dir / "live").resolve()
        now = time.time()
        AtomicJsonStore(root / MCP_REQUEST_FILENAME).write({"ts": now})
        stem = f"live-{safe_name(instance_id)}"
        metadata = AtomicJsonStore(root / f"{stem}.json").read(default=None)
        image = (root / f"{stem}.jpg").resolve()
        if (not isinstance(metadata, dict) or metadata.get("instance_id") != instance_id
                or not isinstance(metadata.get("ts"), (int, float)) or abs(now - metadata["ts"]) > 6
                or image.parent != root or not image.is_file()):
            return {"ok": True, "available": False, "instance_id": instance_id}
        return {"ok": True, "available": True, "frame": metadata, **image_payload(image)}

    def supervisor_status(self) -> dict[str, Any]:
        try:
            response = send_control({"command": "status"})
        except (OSError, EOFError, TimeoutError, ValueError):
            return {"ok": True, "running": False}
        active = response.get("config")
        same_config = isinstance(active, str) and Path(active).resolve() == self.config.config_path
        return {"ok": True, "running": same_config, "other_supervisor_detected": not same_config,
                **({"scheduler": response.get("scheduler"), "workers": response.get("workers")} if same_config else {})}

    def cancel_supervised_run(self, run_id: str) -> dict[str, Any]:
        if not self.supervisor_status()["running"]:
            raise FileError("supervisor_unavailable", "no matching CLI supervisor is running")
        if not _RECORD_ID.fullmatch(run_id) or run_id in {".", ".."}:
            raise FileError("invalid_run_id", "invalid persistent run ID")
        return send_control({"command": "cancel", "run_id": run_id, "config": str(self.config.config_path)})

    def schedules(self) -> dict[str, Any]:
        config = load_config(self.config.config_path)
        supervisor = self.supervisor_status()
        source = (config.artifact_dir / "scheduler-state.json").resolve()
        state = supervisor.get("scheduler") if supervisor["running"] else AtomicJsonStore(source).read(default={})
        state = state if isinstance(state, dict) else {}
        revisions = config.scheduler.get("task_revisions", {})
        revisions = revisions if isinstance(revisions, dict) else {}
        tasks = []
        for job in config.jobs:
            saved = state.get(job.id, {})
            pending = not isinstance(saved, dict) or revisions.get(job.id) != saved.get("config_revision")
            tasks.append({**asdict(job), "state": None if pending else saved, "pending_reload": pending})
        return {"ok": True, "tasks": tasks, "timezone": config.timezone, "supervisor": supervisor}

    def edit_schedule(self, task_id: str, task: dict[str, Any] | None, revision: str | None) -> dict[str, Any]:
        path = self.files.resolve(self.config.config_path)
        before = path.read_bytes()
        raw = json.loads(before)
        tasks = raw.setdefault("tasks", [])
        index = next((index for index, item in enumerate(tasks) if item["id"] == task_id), None)
        current = tasks[index] if index is not None else None
        if task is None:
            if index is None:
                raise FileError("task_not_found", f"unknown scheduled task: {task_id}")
            del tasks[index]
        else:
            if "id" in task and task["id"] != task_id:
                raise FileError("invalid_task", "task ID does not match")
            updated = {**(current or {}), **task, "id": task_id}
            if updated == current:
                return self._save(path, before, before.decode(), revision)
            if index is None:
                tasks.append(updated)
            else:
                tasks[index] = updated
        revisions = raw.setdefault("scheduler", {}).setdefault("task_revisions", {})
        if task is None or current is None or current.get("schedule") != updated.get("schedule"):
            # Deterministic so preview and apply represent the same configuration.
            revisions[task_id] = _revision(before + json.dumps(tasks, sort_keys=True).encode())
        candidate = parse_config(raw, path)
        if task is not None:
            job = candidate.job(task_id)
            workflow = self.service.loader.load(job.workflow)
            inputs = self.service.loader.normalize_inputs(workflow, job.inputs)
            self.service.loader.validate_input_paths(workflow, inputs)
        text = json.dumps(raw, ensure_ascii=False, indent=2) + "\n"
        if b"\r\n" in before:
            text = text.replace("\n", "\r\n")
        return {**self._save(path, before, text, revision), "supervisor_restart_required": True}
