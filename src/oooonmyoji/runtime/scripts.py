"""Read trusted script signatures without importing user code in the UI or supervisor."""

from __future__ import annotations

import ast
import hashlib
import json
import math
import sys
import traceback
from dataclasses import dataclass
from pathlib import Path
from types import ModuleType
from typing import Any, Callable

from ..exceptions import CancelledError, ConfigError, ScriptTimeoutError
from ..sdk import Game, RecoveryError, ScreenTimeout
from .records import RunStatus
from .script_modules import LocalModule, capture_modules, script_imports


MAX_SOURCE_BYTES = 2 * 1024 * 1024
MAX_SAFE_INTEGER = (1 << 53) - 1


class InvalidEntry(ConfigError):
    def __init__(self, message: str, node: ast.AST) -> None:
        super().__init__(message)
        self.line = getattr(node, "lineno", 1)
        self.column = 1


@dataclass(frozen=True)
class Script:
    path: Path
    source: bytes
    file_hash: str
    defaults: dict[str, Any]
    description: str
    resolution: tuple[int, int] = (1920, 1080)
    timeout_seconds: float = 21600
    modules: tuple[LocalModule, ...] = ()

    def inputs(self, overrides: dict[str, Any]) -> dict[str, Any]:
        values = dict(self.defaults)
        for name, value in overrides.items():
            # JSON transports cannot distinguish 2.0 from 2.
            if type(value) is int and type(self.defaults.get(name)) is float:
                try:
                    value = float(value)
                except OverflowError as exc:
                    raise ConfigError(f"参数须为有限数 {name}") from exc
            if name not in self.defaults or type(value) is not type(self.defaults[name]):
                raise ConfigError(f"{self.path.name} 参数名或类型错误 {name}")
            if type(value) is int and abs(value) > MAX_SAFE_INTEGER:
                raise ConfigError(f"参数 {name} 超出安全整数范围 ±{MAX_SAFE_INTEGER}")
            if isinstance(value, float) and not math.isfinite(value):
                raise ConfigError(f"参数须为有限数 {name}")
            values[name] = value
        return values

    def metadata(self) -> dict[str, Any]:
        return {
            "name": self.path.name, "hash": self.file_hash, "description": self.description,
            "defaults": self.defaults, "types": {k: type(v).__name__ for k, v in self.defaults.items()},
        }


@dataclass(frozen=True)
class ScriptJob:
    id: str
    script: Script
    instance: str
    inputs: dict[str, Any]
    index: int = 0
    count: int = 1


def script_path(root: Path, name: str) -> Path:
    """Use the same local entry names for discovery, authoring and execution."""
    stem = name.removesuffix(".py")
    if (not name.endswith(".py") or not stem or not stem[0].isalnum()
            or not all(char.isalnum() or char in "_ -" for char in stem)
            or stem.upper() in {"CON", "AUX", "PRN", "NUL"}
            or (stem[:3].upper() in ("COM", "LPT") and stem[3:] in tuple("123456789"))):
        raise ConfigError("请选择 scripts 目录下的本地 Python 脚本文件名")
    directory = root.resolve() / "scripts"
    path = directory / name
    if directory.is_symlink() or path.is_symlink() or path.resolve() != path:
        raise ConfigError(f"脚本目录和文件不能是链接 {name}")
    return path


def read_source(root: Path, name: str) -> tuple[Path, bytes]:
    path = script_path(root, name)
    try:
        with path.open("rb") as stream:
            source = stream.read(MAX_SOURCE_BYTES + 1)
    except OSError as exc:
        raise ConfigError(f"{name}: {exc}") from exc
    if len(source) > MAX_SOURCE_BYTES:
        raise ConfigError(f"{name} 文件超过 2 MB")
    return path, source


def read_script(root: Path, name: str, *, include_modules: bool = True) -> Script:
    return parse_script(*read_source(root, name), include_modules=include_modules)


def parse_script(path: Path, source: bytes, *, include_modules: bool = False) -> Script:
    """Parse editor buffers and files identically, without importing or running them."""
    name = path.name
    if len(source) > MAX_SOURCE_BYTES:
        raise ConfigError(f"{name} 文件超过 2 MB")
    try:
        text = source.decode("utf-8-sig")
        tree = ast.parse(text, str(path))
        compile(tree, str(path), "exec")
    except (SyntaxError, ValueError, RecursionError) as exc:
        raise ConfigError(f"{name}: {exc}") from exc
    entries = [n for n in tree.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == "run"]
    if len(entries) != 1 or isinstance(entries[0], ast.AsyncFunctionDef):
        raise InvalidEntry(f"{name} 需要一个同步入口 def run(game, ...)", entries[-1] if entries else tree)
    fn = entries[0]
    args = fn.args
    if not args.args or args.args[0].arg != "game" or args.posonlyargs or args.kwarg or args.vararg or len(args.defaults) != len(args.args) - 1:
        raise InvalidEntry(f"{name} 参数需写成 def run(game, 轮数=1)", fn)
    defaults = {}
    for param, expr in zip(args.args[1:] + args.kwonlyargs, args.defaults + args.kw_defaults, strict=True):
        try:
            value = ast.literal_eval(expr) if expr else None
        except (ValueError, TypeError):
            value = None
        if type(value) not in (str, int, float, bool) or (isinstance(value, float) and not math.isfinite(value)):
            raise InvalidEntry(f"{name} 参数 {param.arg} 需要字符串、布尔或数字常量默认值", param)
        if type(value) is int and abs(value) > MAX_SAFE_INTEGER:
            raise InvalidEntry(f"{name} 参数 {param.arg} 超出安全整数范围 ±{MAX_SAFE_INTEGER}", expr or param)
        defaults[param.arg] = value
    return Script(
        path, source, hashlib.sha256(source).hexdigest(), defaults,
        ast.get_docstring(fn) or ast.get_docstring(tree) or "",
        modules=capture_modules(path, tree) if include_modules else (),
    )


@dataclass
class ScriptResult:
    status: RunStatus
    output: Any = None
    error: str | None = None
    error_category: str | None = None
    error_location: dict[str, Any] | None = None


def error_location(script: Script, exc: BaseException) -> dict[str, Any] | None:
    """Report the innermost user frame, including exceptions outside game.step()."""
    root = script.path.parent
    if isinstance(exc, SyntaxError) and exc.filename and exc.lineno:
        location = Path(exc.filename)
        if location.is_relative_to(root):
            return {"file": "scripts/" + location.relative_to(root).as_posix(), "line": exc.lineno}
    source = None
    for frame, line in traceback.walk_tb(exc.__traceback__):
        location = Path(frame.f_code.co_filename)
        if location.is_relative_to(root):
            source = {"file": "scripts/" + location.relative_to(root).as_posix(),
                      "line": line, "function": frame.f_code.co_name}
    return source


def invoke(script: Script, game: Game, overrides: dict[str, Any]) -> Any:
    """Run the same validated source snapshot on either the live or replay SDK."""
    inputs = script.inputs(overrides)
    module = ModuleType(f"_script_{script.file_hash}")
    module.__file__ = str(script.path)
    module.__package__ = "scripts"
    sys.modules[module.__name__] = module
    try:
        game.check()
        with script_imports(script.path.parent, script.modules):
            exec(compile(script.source.decode("utf-8-sig"), str(script.path), "exec", dont_inherit=True), module.__dict__)
            output = module.run(game, **inputs)
            game.check()
            json.dumps(output, allow_nan=False)
            return output
    finally:
        sys.modules.pop(module.__name__, None)


def execute_script(script: Script, job: ScriptJob, context: Any, on_step: Callable[..., None], on_start: Callable[..., None]) -> ScriptResult:
    game = Game(context, index=job.index, count=job.count, timeout=script.timeout_seconds, on_step=on_step, on_start=on_start)
    try:
        return ScriptResult(RunStatus.SUCCEEDED, invoke(script, game, job.inputs))
    except CancelledError as exc:
        return ScriptResult(RunStatus.CANCELLED, error=str(exc), error_category="cancelled")
    except (Exception, SystemExit) as exc:
        category = "script"
        if isinstance(exc, ScreenTimeout):
            category = "not_matched"
        elif isinstance(exc, RecoveryError):
            category = "recovery_limit"
        elif isinstance(exc, ScriptTimeoutError):
            category = "script_timeout"
        else:
            category = getattr(getattr(exc, "category", None), "value", category)
        return ScriptResult(RunStatus.FAILED, error=traceback.format_exc(limit=-8), error_category=category,
                            error_location=error_location(script, exc))
