"""Capture local imports for one launch and isolate their module cache per invocation."""

from __future__ import annotations

import ast
import hashlib
import importlib.abc
import importlib.util
import sys
from collections.abc import Iterator, Sequence
from importlib.machinery import ModuleSpec
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from types import ModuleType

from ..exceptions import ConfigError


@dataclass(frozen=True)
class LocalModule:
    name: str
    path: Path
    source: bytes
    digest: str
    package: bool


def _imports(tree: ast.Module, package: str) -> Iterator[str]:
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name == "scripts" or alias.name.startswith("scripts."):
                    yield alias.name
        elif isinstance(node, ast.ImportFrom):
            try:
                base = importlib.util.resolve_name("." * node.level + (node.module or ""), package)
            except ImportError:
                continue
            if base == "scripts" or base.startswith("scripts."):
                yield base
                for alias in node.names:
                    if alias.name != "*":
                        yield f"{base}.{alias.name}"


def _read_module(root: Path, name: str) -> LocalModule | None:
    parts = name.split(".")
    if parts[0] != "scripts" or not all(part.isidentifier() for part in parts):
        return None
    base = root.joinpath(*parts[1:])
    package = base.is_dir()
    path = base / "__init__.py" if package else base.with_suffix(".py")
    if not path.is_file() and not package:
        return None
    if path.resolve() != path or path.is_symlink():
        raise ConfigError(f"脚本辅助模块不能是链接 {name}")
    try:
        source = path.read_bytes() if path.is_file() else b""
    except OSError as exc:
        raise ConfigError(f"读取辅助模块失败 {path.name}: {exc}") from exc
    return LocalModule(name, path, source, hashlib.sha256(source).hexdigest(), package)


def capture_modules(entry: Path, tree: ast.Module) -> tuple[LocalModule, ...]:
    """Follow only statically referenced scripts.* modules. Never execute a helper."""
    pending = list(_imports(tree, "scripts"))
    found: list[LocalModule] = []
    seen: set[str] = set()
    while pending:
        parts = pending.pop().split(".")
        for index in range(1, len(parts) + 1):
            name = ".".join(parts[:index])
            if name in seen:
                continue
            seen.add(name)
            module = _read_module(entry.parent, name)
            if module is None:
                continue
            found.append(module)
            try:
                child = ast.parse(module.source, str(module.path))
            except (SyntaxError, ValueError, RecursionError):
                # Keep the exact source. Python reports the error if the import is reached.
                continue
            package = name if module.package else name.rpartition(".")[0]
            pending.extend(_imports(child, package))
    return tuple(found)


class _ScriptImports(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    def __init__(self, root: Path, modules: tuple[LocalModule, ...]) -> None:
        self.root = root
        self.modules = {module.name: module for module in modules}

    def find_spec(self, fullname: str, path: Sequence[str] | None = None,
                  target: ModuleType | None = None) -> ModuleSpec | None:
        if fullname != "scripts" and not fullname.startswith("scripts."):
            return None
        module = self.modules.get(fullname)
        if module is None:
            # Computed import names cannot be resolved by static inspection.
            module = _read_module(self.root, fullname)
            if module is None:
                raise ModuleNotFoundError(f"No module named {fullname!r}", name=fullname)
            self.modules[fullname] = module
        return importlib.util.spec_from_loader(fullname, self, origin=str(module.path), is_package=module.package)

    def exec_module(self, module: ModuleType) -> None:
        local = self.modules[module.__name__]
        module.__file__ = str(local.path)
        if local.package:
            module.__path__ = [str(local.path.parent)]
        exec(compile(local.source, str(local.path), "exec", dont_inherit=True), module.__dict__)


@contextmanager
def script_imports(directory: Path, modules: tuple[LocalModule, ...]) -> Iterator[None]:
    """One worker executes one script at a time. Restore host modules even on failure."""
    finder = _ScriptImports(directory, modules)
    saved = {name: value for name, value in sys.modules.copy().items() if name == "scripts" or name.startswith("scripts.")}
    for name in saved:
        del sys.modules[name]
    sys.meta_path.insert(0, finder)
    try:
        yield
    finally:
        if finder in sys.meta_path:
            sys.meta_path.remove(finder)
        for name in list(sys.modules):
            if name == "scripts" or name.startswith("scripts."):
                sys.modules.pop(name, None)
        sys.modules.update(saved)
