"""Project context and safe screenshot/template operations for the MCP factory."""

from __future__ import annotations

import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
from base64 import b64encode
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator

from ..actions import build_action_registry
from ..config.loader import load_config
from ..devices.factory import connect_at_task_boundary
from ..exceptions import ConfigError, WorkflowError
from ..runtime.instances import discover_runtime_instances, ensure_runtime_instance, expand_runtime_instances
from ..runtime.one_shot import ActionRunResult, run_single_action
from ..vision.image import frame_to_bgr
from ..workflows.dsl import WORKFLOW_SUFFIX, DslError, emit_runtime_document, parse_document
from ..workflows.graph_compile import compile_graph
from ..workflows.graph_schema import GRAPH_SCHEMA
from ..workflows.loader import WorkflowLoader
from ..workflows.validator import WORKFLOW_SCHEMA, validate_workflow
from .runs import RunManager, terminate_process_tree


PROJECT_GUIDE = """# AutoFlow Studio MCP

新任务默认编写 scripts/ 下的 Python 入口。先用 get_script_sdk 查询已安装的 SDK 签名。
用 list_python_scripts、read_python_script 查看现有脚本，调用 check_python_script 检查源码和参数。
调用 save_python_script 保存，覆盖时必须提供读到的 expected_hash。不得在未授权时运行脚本。

仅在维护旧图时使用 list_actions、list_workflows、list_assets 查询项目上下文。
工作流源文件采用 v6 .owf 文本，可用 validate_owf 校验、save_owf_template 保存到
workflows/generated/。validate_workflow 和 save_workflow_template 继续接收 v4 运行时 JSON。
图片模板可通过 capture_screen、select_roi 和 create_template_asset 保存到
assets/templates/generated/。

修改现有流程时，先调用 edit_workflow_node 预览差异，再携带返回的 revision 与
相同改动申请保存。get_workflow_history 支持读取桌面端和 MCP 记录的版本。

start_workflow_test 接受节点 ID、临时参数和截图，可用之前的截图离线复测视觉节点。
不提供截图时使用设备。用 get_workflow_test_status 查事件，用 control_workflow_test
暂停、单步、继续或停止。测试 ID 仅在当前 MCP 服务内有效。

整条运行使用 run_workflow。wait=false 返回会话管理 ID，用 get_run_status 和
cancel_run 查询或停止。持久运行 ID 用于 list_run_history、get_run_details 和
cancel_supervised_run。后者只对同一配置的常驻 CLI 监督器生效。
get_run_details 可返回步骤、识别结果和截图；get_live_workflow_frame 请求并读取
运行时预览，首次调用可能尚无画面。read_project_image 可读取其他项目截图。

用 list_schedules 查询任务，用 edit_schedule 预览及保存增删改。已运行的 CLI
监督器需要重启才会采用修改后的配置。

默认 ask 模式下，项目文件、诊断和测试数据读取、设备执行、测试控制、编辑保存、
任务取消及删除走本机审批。内置目录查询、设备截图、工作流校验以及受控的模板
生成无需弹窗。被拒绝或超时的调用返回 approval_required。可用 server_info
查看实际审批策略、会话授权和审计路径。覆盖及删除项目文件前会备份。
"""


MAX_WORKFLOW_BYTES = 512 * 1024
WORKFLOW_NAME_PATTERN = re.compile(r"[a-z0-9][a-z0-9_-]{0,63}\Z")
TEMPLATE_NAME_PATTERN = re.compile(r"[a-z0-9][a-z0-9_-]{0,63}\Z")
MAX_CAPTURE_BYTES = 16 * 1024 * 1024
MAX_CAPTURE_CACHE = 4
MAX_TEMPLATE_BYTES = 8 * 1024 * 1024
ROI_EDITOR_TIMEOUT_SECONDS = 10 * 60
RUN_WORKFLOW_DEFAULT_TIMEOUT = 30 * 60.0
RUN_WORKFLOW_MAX_TIMEOUT = 6 * 60 * 60.0
# 事件字段里可能塞着整张截图的 base64，回传前按长度丢弃。
_EVENT_VALUE_LIMIT = 600


def _parse_cli_payload(stdout: str | None) -> dict[str, Any] | None:
    """Extract the CLI's JSON object from captured stdout."""

    if not stdout:
        return None
    text = stdout.strip()
    if not text:
        return None
    try:
        value = json.loads(text)
    except json.JSONDecodeError:
        start = text.find("{")
        if start < 0:
            return None
        try:
            value, _ = json.JSONDecoder().raw_decode(text[start:])
        except json.JSONDecodeError:
            return None
    return value if isinstance(value, dict) else None


def _compact_event(event: dict[str, Any]) -> dict[str, Any]:
    """Drop oversized values so run events stay readable in a tool result."""

    compact: dict[str, Any] = {}
    for key, value in event.items():
        if isinstance(value, str) and len(value) > _EVENT_VALUE_LIMIT:
            compact[key] = f"<{len(value)} chars omitted>"
        elif isinstance(value, (str, int, float, bool)) or value is None:
            compact[key] = value
        elif isinstance(value, list) and len(value) <= 20 and all(isinstance(item, (str, int, float, bool)) for item in value):
            compact[key] = value
    return compact


_terminate_process_tree = terminate_process_tree


class ProjectContextService:
    """Expose project metadata without starting the automation runtime."""

    def __init__(self, config_path: Path | str) -> None:
        self.config_path = Path(config_path).resolve()
        self.config = load_config(self.config_path)
        self.registry = build_action_registry(self.config.action_dir)
        self.loader = WorkflowLoader(
            self.config.workflow_dir,
            self.registry,
            project_root=self.config.root_dir,
        )
        self.asset_root = (self.config.root_dir / "assets" / "templates").resolve()
        self._captures: dict[str, dict[str, Any]] = {}
        self._capture_order: list[str] = []
        self.runs = RunManager()

    @property
    def project_root(self) -> Path:
        return self.config.root_dir

    def _relative(self, path: Path) -> str:
        """Return a project-relative POSIX path for an in-project file."""

        return path.resolve().relative_to(self.project_root).as_posix()

    def _display_path(self, path: Path) -> str:
        """Prefer a project-relative path, but keep configured artifact dirs outside the project readable."""

        resolved = path.resolve()
        try:
            return resolved.relative_to(self.project_root).as_posix()
        except ValueError:
            return resolved.as_posix()

    def info(self) -> dict[str, Any]:
        return {
            "project_root": str(self.project_root),
            "config": self._relative(self.config_path)
            if self.config_path.is_relative_to(self.project_root)
            else str(self.config_path),
            "workflow_dir": self._relative(self.config.workflow_dir),
            "asset_dir": self._relative(self.asset_root),
            "write_scope": "workflows/generated/ and assets/templates/generated/",
            "device_read_tools_enabled": True,
            "execution_tools_enabled": True,
            "phase": "workflow-authoring-and-diagnostics",
        }

    def list_instances(self) -> dict[str, Any]:
        instances = discover_runtime_instances(self.config)
        return {"ok": True, "instances": [
            {"id": item.id, "backend": item.backend, "mumu_index": item.mumu_index,
             "adb_serial": item.adb_serial, "display_name": item.display_name}
            for item in instances
        ], "count": len(instances)}

    def doctor(self) -> dict[str, Any]:
        return self.diagnose(self.config_path, self.project_root)

    @staticmethod
    def diagnose(config_path: Path, project_root: Path) -> dict[str, Any]:
        """Isolate dependency imports and their stdout from the MCP process."""
        try:
            process = subprocess.run(
                [sys.executable, "-m", "src.oooonmyoji.cli", "--config", str(config_path), "doctor"],
                cwd=str(project_root), capture_output=True, text=True, encoding="utf-8",
                errors="replace", timeout=120,
            )
        except subprocess.TimeoutExpired:
            return {"ok": False, "code": "doctor_timeout"}
        checks = _parse_cli_payload(process.stdout)
        return {"ok": process.returncode == 0 and checks is not None, "checks": checks or {},
                "exit_code": process.returncode, "stderr_tail": process.stderr[-1500:]}

    def get_run_status(self, run_id: str | None = None) -> dict[str, Any]:
        result = self.runs.status(run_id)
        if run_id is not None and result.get("events_file"):
            result["steps_tail"] = self._tail_events(self.project_root / result["events_file"])
        return result

    def cancel_run(self, run_id: str) -> dict[str, Any]:
        return self.runs.cancel(run_id)

    def list_actions(self) -> dict[str, Any]:
        actions: list[dict[str, Any]] = []
        for spec in self.registry.specs():
            actions.append(
                {
                    "name": spec.name,
                    "version": spec.version,
                    "description": spec.description,
                    "input_schema": spec.input_schema,
                    "output_schema": spec.output_schema,
                    "retry_safe": spec.retry_safe,
                    "side_effect": spec.side_effect,
                    "source": self._relative(Path(spec.source))
                    if Path(spec.source).is_relative_to(self.project_root)
                    else spec.source,
                }
            )
        return {"actions": actions, "count": len(actions)}

    def get_action(self, action_name: str) -> dict[str, Any]:
        spec = self.registry.get(action_name)
        return {
            "name": spec.name,
            "version": spec.version,
            "description": spec.description,
            "input_schema": spec.input_schema,
            "output_schema": spec.output_schema,
            "retry_safe": spec.retry_safe,
            "side_effect": spec.side_effect,
            "source": self._relative(Path(spec.source))
            if Path(spec.source).is_relative_to(self.project_root)
            else spec.source,
        }

    def list_workflows(self) -> dict[str, Any]:
        workflows = self.loader.discover()
        values: list[dict[str, Any]] = []
        for workflow_id, spec in sorted(workflows.items()):
            values.append(
                {
                    "id": workflow_id,
                    "version": spec.version,
                    "description": spec.description,
                    "path": self._relative(spec.path),
                    "file_hash": spec.file_hash,
                    "resolution": list(spec.resolution),
                    "inputs": spec.raw.get("inputs", {}),
                    "variables": spec.raw.get("variables", {}),
                    "nodes": [
                        {
                            "id": node.id,
                            "type": node.type,
                            "name": node.name,
                            "action": node.action,
                            "children": list(node.children),
                        }
                        for node in spec.nodes
                    ],
                }
            )
        return {"workflows": values, "count": len(values)}

    def get_workflow(self, workflow: str) -> dict[str, Any]:
        spec = self.loader.load(workflow)
        return {
            "id": spec.workflow_id,
            "version": spec.version,
            "path": self._relative(spec.path),
            "file_hash": spec.file_hash,
            "workflow": spec.raw,
        }

    @staticmethod
    def _image_dimensions(path: Path) -> list[int] | None:
        """Read dimensions for PNG assets without adding an image dependency."""

        try:
            payload = path.read_bytes()
        except OSError:
            return None
        if len(payload) >= 24 and payload[:8] == b"\x89PNG\r\n\x1a\n":
            width = int.from_bytes(payload[16:20], "big")
            height = int.from_bytes(payload[20:24], "big")
            if width > 0 and height > 0:
                return [width, height]
        return None

    def list_assets(self) -> dict[str, Any]:
        if not self.asset_root.is_dir():
            return {"assets": [], "count": 0, "root": self._relative(self.asset_root)}

        assets: list[dict[str, Any]] = []
        for path in sorted(self.asset_root.rglob("*")):
            if not path.is_file() or path.is_symlink():
                continue
            try:
                relative_to_assets = path.resolve().relative_to(self.asset_root)
                relative_to_project = path.resolve().relative_to(self.project_root)
                size = path.stat().st_size
            except (OSError, ValueError):
                continue
            parts = relative_to_assets.parts
            assets.append(
                {
                    "path": relative_to_project.as_posix(),
                    "kind": path.suffix.lower().lstrip(".") or "file",
                    "size_bytes": size,
                    "dimensions": self._image_dimensions(path)
                    if path.suffix.lower() == ".png"
                    else None,
                    "category": parts[0] if parts else "",
                }
            )
        return {"root": self._relative(self.asset_root), "assets": assets, "count": len(assets)}

    @staticmethod
    def _encode_png(image: Any) -> bytes:
        try:
            import cv2
        except ImportError as exc:  # pragma: no cover - declared runtime dependency
            raise ConfigError("OpenCV and numpy are required for device image capture") from exc
        try:
            encoded, payload = cv2.imencode(".png", image.copy())
        except (AttributeError, cv2.error) as exc:
            raise ConfigError("unable to encode device screenshot as PNG") from exc
        if not encoded:
            raise ConfigError("unable to encode device screenshot as PNG")
        return payload.tobytes()

    def _remember_capture(self, capture_id: str, snapshot: dict[str, Any]) -> None:
        self._captures[capture_id] = snapshot
        self._capture_order.append(capture_id)
        while len(self._capture_order) > MAX_CAPTURE_CACHE:
            expired = self._capture_order.pop(0)
            self._captures.pop(expired, None)

    def capture_screen(self, instance_id: str = "mumu-0") -> dict[str, Any]:
        """Capture one device frame without sending any input event."""

        if not isinstance(instance_id, str) or not instance_id.strip():
            raise ValueError("instance_id must be a non-empty string")
        runtime_config = expand_runtime_instances(self.config)
        runtime_config = ensure_runtime_instance(runtime_config, instance_id)
        try:
            instance = runtime_config.instance(instance_id)
        except StopIteration as exc:
            raise ConfigError(f"unknown runtime instance: {instance_id}") from exc
        if not instance.enabled:
            raise ConfigError(f"runtime instance is disabled: {instance_id}")

        device = None
        try:
            device, used_adb = connect_at_task_boundary(
                runtime_config,
                instance,
                attempts=runtime_config.retry.connection_attempts,
                base_delay_seconds=runtime_config.retry.base_delay_seconds,
                max_delay_seconds=runtime_config.retry.max_delay_seconds,
            )
            image = frame_to_bgr(device.capture()).copy()
            height, width = image.shape[:2]
            if width < 1 or height < 1:
                raise ConfigError("device screenshot has invalid dimensions")
            png_bytes = self._encode_png(image)
            if len(png_bytes) > MAX_CAPTURE_BYTES:
                raise ConfigError(f"device screenshot exceeds {MAX_CAPTURE_BYTES} bytes")
        finally:
            if device is not None:
                try:
                    device.close()
                except Exception:
                    pass

        capture_id = secrets.token_urlsafe(18)
        snapshot = {
            "png_bytes": png_bytes,
            "width": int(width),
            "height": int(height),
            "instance": instance_id,
            "backend": "adb" if used_adb else "mumu",
        }
        self._remember_capture(capture_id, snapshot)
        return {
            "capture_id": capture_id,
            "instance": instance_id,
            "backend": snapshot["backend"],
            "width": int(width),
            "height": int(height),
            "reference_resolution": [int(width), int(height)],
            "image_base64": b64encode(png_bytes).decode("ascii"),
        }

    def _template_target(self, name: str) -> tuple[str, Path]:
        if not isinstance(name, str) or not name.strip():
            raise ValueError("name must be a non-empty string")
        value = name.strip().replace("\\", "/")
        if value.lower().endswith(".png"):
            value = value[:-4]
        if TEMPLATE_NAME_PATTERN.fullmatch(value) is None:
            raise ValueError("name must match [a-z0-9][a-z0-9_-]{0,63} and may end with .png")
        generated_dir = (self.asset_root / "generated").resolve()
        try:
            generated_dir.relative_to(self.asset_root)
            generated_dir.relative_to(self.project_root)
        except ValueError as exc:
            raise ConfigError("generated asset directory must stay below the project root") from exc
        target = (generated_dir / f"{value}.png").resolve()
        try:
            target.relative_to(generated_dir)
            target.relative_to(self.asset_root)
        except ValueError as exc:
            raise ConfigError("generated asset path is invalid") from exc
        return f"assets/templates/generated/{value}.png", target

    @staticmethod
    def _validate_roi(roi: Any, width: int, height: int) -> list[int]:
        if not isinstance(roi, (list, tuple)) or len(roi) != 4:
            raise ValueError("roi must contain x, y, width, height")
        values: list[int] = []
        for value in roi:
            if isinstance(value, bool) or not isinstance(value, int):
                raise ValueError("roi values must be integers")
            values.append(value)
        x, y, roi_width, roi_height = values
        if x < 0 or y < 0 or roi_width < 1 or roi_height < 1:
            raise ValueError("roi must have non-negative origin and positive size")
        if x + roi_width > width or y + roi_height > height:
            raise ValueError(f"roi is outside screenshot: {values}, screenshot={width}x{height}")
        return values

    @staticmethod
    def _validate_reference_resolution(value: Any, default: list[int]) -> list[int]:
        if value is None:
            return default
        if not isinstance(value, (list, tuple)) or len(value) != 2:
            raise ValueError("reference_resolution must contain width and height")
        result: list[int] = []
        for item in value:
            if isinstance(item, bool) or not isinstance(item, int) or item < 1:
                raise ValueError("reference_resolution values must be positive integers")
            result.append(item)
        return result

    def select_roi(
        self,
        capture_id: str,
        reference_resolution: list[int] | None = None,
        timeout_seconds: int = ROI_EDITOR_TIMEOUT_SECONDS,
    ) -> dict[str, Any]:
        """Open the existing ROI picker against a cached screenshot."""

        if not isinstance(capture_id, str) or not capture_id.strip():
            raise ValueError("capture_id must be a non-empty string")
        if isinstance(timeout_seconds, bool) or not isinstance(timeout_seconds, int) or timeout_seconds < 30:
            raise ValueError("timeout_seconds must be an integer >= 30")
        snapshot = self._captures.get(capture_id)
        if snapshot is None:
            raise ValueError("capture_id is unknown or has expired; call capture_screen again")
        reference = self._validate_reference_resolution(
            reference_resolution,
            [snapshot["width"], snapshot["height"]],
        )

        with tempfile.TemporaryDirectory(prefix="oooonmyoji-mcp-roi-") as temporary_dir:
            temporary_root = Path(temporary_dir)
            image_path = temporary_root / "capture.png"
            result_path = temporary_root / "selection.json"
            image_path.write_bytes(snapshot["png_bytes"])
            command = [
                sys.executable,
                "-m",
                "src.oooonmyoji.tools.roi_editor",
                "--image",
                str(image_path),
                "--select-roi",
                "--result-file",
                str(result_path),
                "--reference-width",
                str(reference[0]),
                "--reference-height",
                str(reference[1]),
            ]
            try:
                completed = subprocess.run(
                    command,
                    cwd=str(self.project_root),
                    capture_output=True,
                    text=True,
                    timeout=timeout_seconds,
                    check=False,
                )
            except subprocess.TimeoutExpired as exc:
                raise ConfigError(f"ROI 选择窗口超过 {timeout_seconds} 秒未完成") from exc
            except OSError as exc:
                raise ConfigError(f"无法启动 ROI 选择工具: {exc}") from exc
            if completed.returncode != 0:
                detail = (completed.stderr or completed.stdout or "ROI 选择工具退出失败").strip()
                raise ConfigError(detail[-2000:])
            if not result_path.is_file():
                raise ValueError("ROI 选择已取消或未确认；请在窗口中框选并确认")
            try:
                result = json.loads(result_path.read_text(encoding="utf-8"))
            except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
                raise ConfigError("ROI 选择工具返回了无效结果") from exc
            if not isinstance(result, dict):
                raise ConfigError("ROI 选择工具返回的结果不是对象")
            image_rect = self._validate_roi(
                result.get("image_rect"),
                snapshot["width"],
                snapshot["height"],
            )
            reference_rect = result.get("reference_rect")
            if not isinstance(reference_rect, list) or len(reference_rect) != 4:
                raise ConfigError("ROI 选择工具未返回有效 reference_rect")
            if any(isinstance(item, bool) or not isinstance(item, int) for item in reference_rect):
                raise ConfigError("ROI 选择工具返回的 reference_rect 必须是整数")

        return {
            "ok": True,
            "selected": True,
            "capture_id": capture_id,
            "source_instance": snapshot["instance"],
            "image_rect": image_rect,
            "reference_rect": reference_rect,
            "image_size": [snapshot["width"], snapshot["height"]],
            "reference_resolution": reference,
        }

    @staticmethod
    def _atomic_write_bytes(target: Path, payload: bytes) -> None:
        temporary_path: Path | None = None
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(
                mode="wb",
                prefix=f".{target.stem}.",
                suffix=".tmp",
                dir=target.parent,
                delete=False,
            ) as temporary:
                temporary.write(payload)
                temporary.flush()
                os.fsync(temporary.fileno())
                temporary_path = Path(temporary.name)
            os.replace(temporary_path, target)
        except OSError:
            if temporary_path is not None:
                try:
                    temporary_path.unlink(missing_ok=True)
                except OSError:
                    pass
            raise

    def create_template_asset(
        self,
        capture_id: str,
        roi: list[int],
        name: str,
        overwrite: bool = False,
    ) -> dict[str, Any]:
        """Crop an in-memory capture and save it below assets/templates/generated/."""

        if not isinstance(capture_id, str) or not capture_id.strip():
            raise ValueError("capture_id must be a non-empty string")
        if not isinstance(overwrite, bool):
            raise ValueError("overwrite must be a boolean")
        snapshot = self._captures.get(capture_id)
        if snapshot is None:
            raise ValueError("capture_id is unknown or has expired; call capture_screen again")

        try:
            import cv2
            import numpy as np
        except ImportError as exc:  # pragma: no cover - declared runtime dependency
            raise ConfigError("OpenCV and numpy are required for template asset generation") from exc
        encoded = np.frombuffer(snapshot["png_bytes"], dtype=np.uint8)
        image = cv2.imdecode(encoded, cv2.IMREAD_COLOR)
        if image is None:
            raise ConfigError("stored device screenshot is unreadable")
        values = self._validate_roi(roi, int(image.shape[1]), int(image.shape[0]))
        x, y, width, height = values
        cropped = image[y : y + height, x : x + width].copy()
        png_bytes = self._encode_png(cropped)
        if len(png_bytes) > MAX_TEMPLATE_BYTES:
            raise ConfigError(f"template asset exceeds {MAX_TEMPLATE_BYTES} bytes")

        relative_path, target = self._template_target(name)
        if target.exists() and not overwrite:
            return {
                "ok": False,
                "saved": False,
                "error": "asset already exists",
                "code": "file_exists",
                "path": relative_path,
            }
        try:
            self._atomic_write_bytes(target, png_bytes)
        except OSError as exc:
            return {
                "ok": False,
                "saved": False,
                "error": f"unable to save template asset: {exc}",
                "code": "write_failed",
                "path": relative_path,
            }
        return {
            "ok": True,
            "saved": True,
            "path": relative_path,
            "capture_id": capture_id,
            "source_instance": snapshot["instance"],
            "roi": values,
            "dimensions": [width, height],
            "reference_resolution": [snapshot["width"], snapshot["height"]],
            "size_bytes": len(png_bytes),
            "image_base64": b64encode(png_bytes).decode("ascii"),
        }

    @staticmethod
    def _schema_path(path: Any) -> str:
        result = "workflow"
        for item in path:
            if isinstance(item, int):
                result += f"[{item}]"
            else:
                result += f".{item}"
        return result

    @staticmethod
    def _error_code(message: str) -> str:
        lowered = message.lower()
        if "does not exist" in lowered and "template" in lowered:
            return "asset_not_found"
        if "escapes" in lowered or "must stay below" in lowered:
            return "path_outside_project"
        if "unknown action" in lowered:
            return "unknown_action"
        if "duplicate" in lowered:
            return "duplicate_id"
        if "reference" in lowered or "binding" in lowered:
            return "invalid_reference"
        if "input" in lowered or "variable" in lowered:
            return "input_or_variable_error"
        if "node" in lowered or "root" in lowered or "child" in lowered:
            return "tree_structure_error"
        return "validation_error"

    @classmethod
    def _semantic_error(cls, exc: Exception) -> dict[str, str]:
        message = str(exc)
        node_match = re.search(r"nodes\[\d+\](?:\.[A-Za-z0-9_.\[\]-]+)?", message)
        path = node_match.group(0) if node_match else "workflow"
        return {
            "path": path,
            "code": cls._error_code(message),
            "message": message,
        }

    def _referenced_assets(self, raw: dict[str, Any]) -> list[dict[str, Any]]:
        references: list[tuple[str, str]] = []
        nodes = raw.get("nodes", [])
        if isinstance(nodes, list):
            for index, node in enumerate(nodes):
                if not isinstance(node, dict):
                    continue
                params = node.get("params")
                if not isinstance(params, dict):
                    continue
                template = params.get("template")
                if isinstance(template, str):
                    references.append((template, f"nodes[{index}].params.template"))

        inputs = raw.get("inputs", {})
        if isinstance(inputs, dict):
            for name, definition in inputs.items():
                if not isinstance(definition, dict) or not isinstance(definition.get("default"), str):
                    continue
                if definition.get("type") in {"asset", "path"}:
                    references.append((definition["default"], f"inputs.{name}.default"))

        result: list[dict[str, Any]] = []
        seen: set[tuple[str, str]] = set()
        for value, source in references:
            key = (value, source)
            if key in seen:
                continue
            seen.add(key)
            candidate = Path(value)
            try:
                resolved = candidate.resolve() if candidate.is_absolute() else (self.project_root / candidate).resolve()
                resolved.relative_to(self.project_root)
            except (OSError, ValueError):
                result.append({"path": value, "source": source, "exists": False})
                continue
            result.append(
                {
                    "path": self._relative(resolved),
                    "source": source,
                    "exists": resolved.is_file(),
                }
            )
        return result

    def validate_owf(self, text: str, *, path: Path | None = None) -> dict[str, Any]:
        name = path.name if path else "draft.owf"
        if len(text.encode("utf-8")) > MAX_WORKFLOW_BYTES:
            return {"ok": False, "errors": [{"path": name, "code": "workflow_too_large",
                                           "message": "workflow document exceeds 512 KiB"}]}
        try:
            graph = parse_document(text, path=name)
        except DslError as exc:
            return {"ok": False, "errors": [{"path": name, "code": "dsl_error",
                                           "line": exc.line, "column": exc.column, "message": str(exc)}]}
        errors = [
            {"path": self._schema_path(error.absolute_path), "code": "schema_error", "message": error.message}
            for error in Draft202012Validator(GRAPH_SCHEMA).iter_errors(graph)
        ]
        if errors:
            return {"ok": False, "errors": errors}
        try:
            raw = compile_graph(graph)
        except WorkflowError as exc:
            return {"ok": False, "errors": [self._semantic_error(exc)]}
        return self.validate_workflow(raw, path=path)

    def validate_workflow(self, raw: Any, *, path: Path | None = None) -> dict[str, Any]:
        """Validate a workflow using the runtime's schema and semantic checks."""

        if not isinstance(raw, dict):
            return {
                "ok": False,
                "errors": [{
                    "path": "workflow",
                    "code": "schema_error",
                    "message": "workflow must be a JSON object",
                }],
                "warnings": [],
                "referenced_assets": [],
            }

        referenced_assets = self._referenced_assets(raw)
        schema_errors = sorted(
            Draft202012Validator(WORKFLOW_SCHEMA).iter_errors(raw),
            key=lambda error: tuple(str(part) for part in error.absolute_path),
        )
        if schema_errors:
            return {
                "ok": False,
                "errors": [
                    {
                        "path": self._schema_path(error.absolute_path),
                        "code": "schema_error",
                        "message": error.message,
                    }
                    for error in schema_errors
                ],
                "warnings": [],
                "referenced_assets": referenced_assets,
            }

        validation_path = path or self.config.workflow_dir / f"__mcp_validation__{WORKFLOW_SUFFIX}"
        try:
            spec = validate_workflow(
                raw,
                validation_path,
                self.registry,
                project_root=self.project_root,
                workflow_dir=self.config.workflow_dir,
            )
            self.loader.validate_paths(spec)
            default_inputs = {
                name: definition["default"]
                for name, definition in raw.get("inputs", {}).items()
                if isinstance(definition, dict) and "default" in definition
            }
            self.loader.validate_input_paths(spec, default_inputs)
        except (ConfigError, OSError, ValueError) as exc:
            return {
                "ok": False,
                "errors": [self._semantic_error(exc)],
                "warnings": [],
                "referenced_assets": referenced_assets,
            }

        return {
            "ok": True,
            "errors": [],
            "warnings": [],
            "referenced_assets": referenced_assets,
            "workflow": {
                "id": spec.workflow_id,
                "version": spec.version,
                "node_count": len(spec.nodes),
                "resolution": list(spec.resolution),
            },
        }

    def save_workflow(
        self,
        raw: Any,
        name: str,
        description: str | None = None,
        overwrite: bool = False,
        *,
        owf_text: str | None = None,
    ) -> dict[str, Any]:
        """Validate and atomically save a generated workflow template."""

        if not isinstance(name, str) or WORKFLOW_NAME_PATTERN.fullmatch(name) is None:
            return {
                "ok": False,
                "saved": False,
                "errors": [{
                    "path": "name",
                    "code": "invalid_name",
                    "message": "name must match [a-z0-9][a-z0-9_-]{0,63}",
                }],
                "warnings": [],
            }
        if description is not None and not isinstance(description, str):
            return {
                "ok": False,
                "saved": False,
                "errors": [{
                    "path": "description",
                    "code": "invalid_description",
                    "message": "description must be a string or null",
                }],
                "warnings": [],
            }
        if not isinstance(overwrite, bool):
            return {
                "ok": False,
                "saved": False,
                "errors": [{
                    "path": "overwrite",
                    "code": "invalid_overwrite",
                    "message": "overwrite must be a boolean",
                }],
                "warnings": [],
            }
        if owf_text is not None:
            validation = self.validate_owf(owf_text)
            payload = owf_text
        elif not isinstance(raw, dict):
            validation = self.validate_workflow(raw)
            validation["saved"] = False
            return validation
        else:
            candidate = deepcopy(raw)
            if description is not None:
                candidate["description"] = description
            validation = self.validate_workflow(candidate)
            payload = emit_runtime_document(candidate) if validation.get("ok", False) else ""

        if not validation.get("ok", False):
            validation["saved"] = False
            return validation

        payload_bytes = payload.encode("utf-8")
        if len(payload_bytes) > MAX_WORKFLOW_BYTES:
            return {
                "ok": False,
                "saved": False,
                "errors": [{
                    "path": "workflow",
                    "code": "workflow_too_large",
                    "message": f"workflow document exceeds {MAX_WORKFLOW_BYTES} bytes",
                }],
                "warnings": [],
                "workflow": validation.get("workflow", {}),
            }

        generated_dir = (self.config.workflow_dir / "generated").resolve()
        try:
            generated_dir.relative_to(self.project_root)
        except ValueError:
            return {
                "ok": False,
                "saved": False,
                "errors": [{
                    "path": "workflows/generated",
                    "code": "path_outside_project",
                    "message": "generated workflow directory must stay below the project root",
                }],
                "warnings": [],
            }

        target = generated_dir / f"{name}{WORKFLOW_SUFFIX}"
        if target.exists() and not overwrite:
            return {
                "ok": False,
                "saved": False,
                "errors": [{
                    "path": "name",
                    "code": "file_exists",
                    "message": f"workflow template already exists: {self._relative(target)}",
                }],
                "warnings": [],
                "path": self._relative(target),
            }

        temporary_path: Path | None = None
        try:
            generated_dir.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(
                mode="wb",
                prefix=f".{name}.",
                suffix=".tmp",
                dir=generated_dir,
                delete=False,
            ) as temporary:
                temporary.write(payload_bytes)
                temporary.flush()
                os.fsync(temporary.fileno())
                temporary_path = Path(temporary.name)
            os.replace(temporary_path, target)
        except OSError as exc:
            if temporary_path is not None:
                try:
                    temporary_path.unlink(missing_ok=True)
                except OSError:
                    pass
            return {
                "ok": False,
                "saved": False,
                "errors": [{
                    "path": self._relative(target),
                    "code": "write_failed",
                    "message": f"unable to save workflow template: {exc}",
                }],
                "warnings": [],
            }

        return {
            "ok": True,
            "saved": True,
            "path": self._relative(target),
            "workflow_id": candidate.get("id"),
            "version": candidate.get("version"),
            "validation": validation,
        }

    # ---- gated execution ------------------------------------------------

    def run_action(
        self,
        action_name: str,
        params: dict[str, Any] | None = None,
        *,
        instance_id: str = "mumu-0",
        reference_resolution: list[int] | None = None,
    ) -> dict[str, Any]:
        """Execute one Action against one instance and report the outcome."""

        if reference_resolution is not None:
            if not isinstance(reference_resolution, (list, tuple)) or len(reference_resolution) != 2:
                raise ValueError("reference_resolution must contain width and height")
            resolution = (int(reference_resolution[0]), int(reference_resolution[1]))
        else:
            resolution = None
        result: ActionRunResult = run_single_action(
            self.config,
            instance_id=instance_id,
            action_name=action_name,
            params=params,
            reference_resolution=resolution,
            registry=self.registry,
        )
        return result.as_payload()

    def run_workflow(
        self,
        workflow: str,
        *,
        instance_id: str = "mumu-0",
        inputs: dict[str, Any] | None = None,
        timeout_seconds: float = RUN_WORKFLOW_DEFAULT_TIMEOUT,
        wait: bool = True,
    ) -> dict[str, Any]:
        if not isinstance(workflow, str) or not workflow.strip():
            raise ValueError("workflow must be a non-empty string")
        if not 30.0 <= float(timeout_seconds) <= RUN_WORKFLOW_MAX_TIMEOUT:
            raise ValueError(f"timeout_seconds must be between 30 and {int(RUN_WORKFLOW_MAX_TIMEOUT)}")
        return self.runs.run(
            lambda run_id: self._execute_workflow(
                workflow, instance_id=instance_id, inputs=inputs,
                timeout_seconds=timeout_seconds, managed_run_id=run_id,
            ),
            workflow=workflow, instance=instance_id, wait=wait,
        )

    def _execute_workflow(
        self,
        workflow: str,
        *,
        instance_id: str,
        inputs: dict[str, Any] | None,
        timeout_seconds: float,
        managed_run_id: str,
    ) -> dict[str, Any]:
        """Run an existing workflow through the project CLI and report the record.

        The CLI is used on purpose: it builds the supervisor, the worker and the
        shared OCR pool exactly like a scheduled run, so a workflow verified here
        behaves the same way later.  Its stdout is captured by this process, which
        keeps the MCP stdio channel clean.
        """

        if not isinstance(workflow, str) or not workflow.strip():
            raise ValueError("workflow must be a non-empty string")
        timeout = float(timeout_seconds)
        if not 30.0 <= timeout <= RUN_WORKFLOW_MAX_TIMEOUT:
            raise ValueError(f"timeout_seconds must be between 30 and {int(RUN_WORKFLOW_MAX_TIMEOUT)}")

        run_dir = (self.config.artifact_dir / "mcp-runs").resolve()
        run_dir.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S")
        events_file = run_dir / f"events-{stamp}-{secrets.token_hex(4)}.jsonl"
        events_relative = self._display_path(events_file)
        command = [
            sys.executable,
            "-m",
            "src.oooonmyoji.cli",
            "--config",
            str(self.config_path),
            "run-workflow",
            workflow,
            "--instance",
            instance_id,
            "--events-file",
            str(events_file),
        ]
        inputs_path: Path | None = None
        try:
            if inputs:
                with tempfile.NamedTemporaryFile(
                    "w",
                    encoding="utf-8",
                    suffix=".json",
                    prefix="mcp-inputs-",
                    delete=False,
                ) as handle:
                    json.dump(inputs, handle, ensure_ascii=False, indent=2)
                    inputs_path = Path(handle.name)
                command += ["--inputs", str(inputs_path)]
            process = subprocess.Popen(
                command,
                cwd=str(self.project_root),
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                start_new_session=os.name != "nt",
            )
            try:
                self.runs.bind(managed_run_id, process, events_relative)
                stdout, stderr = process.communicate(timeout=timeout)
            except subprocess.TimeoutExpired:
                _terminate_process_tree(process)
                stdout, stderr = process.communicate()
                return {
                    "ok": False,
                    "code": "run_timeout",
                    "workflow": workflow,
                    "instance": instance_id,
                    "timeout_seconds": timeout,
                    "events_file": self._display_path(events_file),
                    "stdout_tail": (stdout or "")[-1500:],
                    "stderr_tail": (stderr or "")[-1500:],
                }
            except Exception:
                _terminate_process_tree(process)
                process.communicate()
                raise
        finally:
            if inputs_path is not None:
                inputs_path.unlink(missing_ok=True)

        payload = _parse_cli_payload(stdout)
        status = payload.get("status") if isinstance(payload, dict) else None
        response: dict[str, Any] = {
            "ok": process.returncode == 0 and status == "succeeded",
            "workflow": workflow,
            "instance": instance_id,
            "status": status,
            "exit_code": process.returncode,
            "events_file": self._display_path(events_file),
        }
        if isinstance(payload, dict):
            for key in ("run_id", "group_id", "error", "error_category", "failed_node", "failed_path", "runs"):
                if key in payload:
                    response[key] = payload[key]
        if not isinstance(payload, dict) or process.returncode != 0:
            response["stderr_tail"] = (stderr or "")[-1500:]
        run_id = response.get("run_id")
        if isinstance(run_id, str):
            record = self._run_record(run_id)
            if record is not None:
                response["run_record"] = record
        response["steps_tail"] = self._tail_events(events_file)
        return response

    def _tail_events(self, events_file: Path, *, limit: int = 6) -> list[dict[str, Any]]:
        """Return the last few run events so a failure can be located."""

        if not events_file.is_file():
            return []
        try:
            lines = events_file.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            return []
        events: list[dict[str, Any]] = []
        for line in lines[-60:]:
            line = line.strip()
            if not line:
                continue
            try:
                parsed = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(parsed, dict):
                events.append(_compact_event(parsed))
        return events[-limit:]

    def _run_record(self, run_id: str) -> dict[str, Any] | None:
        path = (self.config.artifact_dir / "runs" / f"{run_id}.json").resolve()
        if not path.is_relative_to((self.config.artifact_dir / "runs").resolve()):
            return None
        if not path.is_file():
            return None
        try:
            record = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
        if not isinstance(record, dict):
            return None
        history = record.get("step_history")
        steps = [_compact_event(step) for step in history[-8:]] if isinstance(history, list) else []
        return {
            "run_id": run_id,
            "status": record.get("status"),
            "workflow_id": record.get("workflow_id"),
            "instance_id": record.get("instance_id"),
            "started_at": record.get("started_at"),
            "finished_at": record.get("finished_at"),
            "error": record.get("error"),
            "error_category": record.get("error_category"),
            "failed_node_id": record.get("failed_node_id"),
            "failed_node_breadcrumb": record.get("failed_node_breadcrumb"),
            "step_count": len(history) if isinstance(history, list) else 0,
            "steps_tail": steps,
            "record_path": self._relative(path),
        }


__all__ = ["PROJECT_GUIDE", "ProjectContextService"]
