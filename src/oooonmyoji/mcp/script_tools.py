"""Python script authoring for both the desktop MCP and the standalone server."""

from __future__ import annotations

from hashlib import sha256
from pathlib import Path
from typing import Any, Callable

from mcp.server import MCPServer

from autoflow.exceptions import ConfigError
from autoflow.runtime.scripts import read_source, script_path
from ..sdk.authoring import describe_sdk, inspect_source, list_scripts
from .approval import ApprovalBroker, RISK_READ, RISK_WRITE
from .files import FileError, ProjectFiles, ScriptWrite

GUIDE = """Python 脚本入口位于 scripts/。先查询 get_script_sdk，用 check_python_script 静态检查源码和参数。
用 list_python_scripts 和 read_python_script 读取现有入口。保存前提供完整源码，覆盖时必须带上读取版本的 expected_hash。
脚本检查不会导入或执行用户代码。截图回放和设备运行在桌面脚本工作台中进行。"""


def register_script_tools(server: MCPServer, broker: Callable[[], ApprovalBroker]) -> None:
    def authorize(tool: str, risk: str, summary: str, **payload: Any) -> dict[str, Any] | None:
        gate = broker()
        decision = gate.request(tool=tool, risk=risk, summary=summary, payload=payload, allow_session=risk == RISK_READ)
        if not decision.approved:
            return gate.denial_payload(decision, tool=tool, risk=risk)
        return None

    @server.tool()
    def get_script_sdk() -> dict[str, Any]:
        """Return installed Python method signatures, entry contract and authoring conventions."""
        return describe_sdk()

    @server.tool()
    def check_python_script(source: str, inputs: dict[str, Any] | None = None) -> dict[str, Any]:
        """Statically check an unsaved Python entry and optional inputs without running user code."""
        return inspect_source("draft.py", source.encode("utf-8"), inputs)

    @server.tool()
    def list_python_scripts() -> dict[str, Any]:
        """List Python entries, parameter types and diagnostics without importing script modules."""
        denied = authorize("list_python_scripts", RISK_READ, "列出 Python 脚本及签名")
        if denied:
            return denied
        return {"scripts": list_scripts(broker().project_root)}

    @server.tool()
    def read_python_script(name: str) -> dict[str, Any]:
        """Read one scripts/ entry including broken drafts and its current revision hash."""
        root = broker().project_root
        script_path(root, name)
        denied = authorize("read_python_script", RISK_READ, f"读取 scripts/{name}", name=name)
        if denied:
            return denied
        _, data = read_source(root, name)
        return {"name": name, "source": data.decode("utf-8-sig"), "hash": sha256(data).hexdigest()}

    @server.tool()
    def save_python_script(name: str, source: str, expected_hash: str | None = None) -> dict[str, Any]:
        """Validate then save a Python entry. For replacements, pass the hash from read_python_script."""
        root = broker().project_root
        path = script_path(root, name)
        checked = inspect_source(name, source.encode("utf-8"))
        if "error" in checked:
            return {"ok": False, **checked}
        files = ProjectFiles(root)
        try:
            pending = ScriptWrite(files, 'scripts/' + name)
        except FileError as exc:
            return exc.payload()
        denied = authorize("save_python_script", RISK_WRITE, f"保存可执行脚本 scripts/{name}",
                           name=name, source=source, expected_hash=expected_hash, hash=checked["hash"])
        if denied:
            return denied
        try:
            with pending:
                return save_locked(files, name, source, expected_hash, path)
        except FileError as exc:
            return exc.payload()

    def save_locked(files: ProjectFiles, name: str, source: str, expected_hash: str | None, path: Path) -> dict[str, Any]:
        root = files.project_root
        if script_path(root, name) != path:
            raise ConfigError("脚本位置已改变")
        lock = path.with_name(f".{path.name}.lock")
        path.parent.mkdir(parents=True, exist_ok=True)
        try:
            lock.mkdir()
        except FileExistsError:
            return {"ok": False, "code": "file_busy", "message": "脚本正在保存，请稍后重试"}
        try:
            expected = None
            if expected_hash is not None:
                _, expected = read_source(root, name)
                if sha256(expected).hexdigest() != expected_hash:
                    return {"ok": False, "code": "file_changed", "message": "请重新读取脚本"}
                if b"\r\n" in expected:
                    source = source.replace("\r\n", "\n").replace("\n", "\r\n")
            if script_path(root, name) != path:
                raise ConfigError("脚本位置已改变")
            result = files.write_locked("scripts/" + name, source, overwrite=expected is not None, expected=expected)
            if result.get("ok"):
                result["hash"] = sha256(source.encode("utf-8")).hexdigest()
            return result
        except FileError as exc:
            return exc.payload()
        finally:
            try:
                lock.rmdir()
            except FileNotFoundError:
                pass
