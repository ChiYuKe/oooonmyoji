"""Read-only Python authoring operations shared by the CLI, desktop and MCP."""

from __future__ import annotations

import inspect
from pathlib import Path
from typing import Any

from autoflow.exceptions import ConfigError
from autoflow.runtime.scripts import parse_script, read_script
from autoflow import Frame, Game, Image, Match, multi_instance


def _diagnostic(name: str, error: ConfigError) -> dict[str, Any]:
    cause = error.__cause__
    return {
        "name": name, "error": str(error),
        "line": getattr(error, "line", getattr(cause, "lineno", None)),
        "column": getattr(error, "column", getattr(cause, "offset", None)),
    }


def inspect_source(name: str, source: bytes, inputs: dict[str, Any] | None = None) -> dict[str, Any]:
    """Never execute the supplied code or evaluate a nonliteral default."""
    try:
        script = parse_script(Path(name), source)
        result = script.metadata()
        result["name"] = name
        if inputs is not None:
            result["inputs"] = script.inputs(inputs)
        return result
    except ConfigError as exc:
        return _diagnostic(name, exc)


def list_scripts(root: Path) -> list[dict[str, Any]]:
    directory = root.resolve() / "scripts"
    if directory.is_symlink() or directory.resolve() != directory:
        raise ConfigError("脚本目录不能是链接")
    rows = []
    for path in sorted(directory.rglob("*.py")):
        rel_parts = path.relative_to(directory).parts
        if any(part.startswith(("_", ".")) for part in rel_parts):
            continue
        rel = path.relative_to(directory).as_posix()
        try:
            rows.append(read_script(root, rel, include_modules=False).metadata())
        except ConfigError as exc:
            rows.append(_diagnostic(rel, exc))
    return rows


def describe_sdk() -> dict[str, Any]:
    """Generate signatures from installed code so editors and agents agree."""
    def methods(cls: type) -> dict[str, Any]:
        result = {}
        for name, method in inspect.getmembers(cls, inspect.isfunction):
            if name.startswith("_"):
                continue
            signature = inspect.signature(method)
            params = list(signature.parameters.values())[1:]
            result[name] = {
                "signature": name + str(signature.replace(parameters=params)),
                "doc": inspect.getdoc(method) or "",
            }
        return result

    return {
        "entry": "def run(game: Game, *, 轮数: int = 1):",
        "imports": "from autoflow import Game, Image",
        "rules": [
            "脚本入口位于 scripts/，共享函数文件名以 _ 开头。",
            "首个参数为 game，其余参数使用字符串、布尔、整数或浮点数默认值。返回值必须能转换为 JSON。",
            "同一次观察用 frame = game.frame() 复用截图，点击后重新观察。",
            "用 with game.step('步骤名') 记录定位信息。长循环调用 game.check()，等待用 game.sleep()。",
            "检查源码不执行代码。截图回放和真实运行只用于可信脚本。",
        ],
        "Game": methods(Game), "Frame": methods(Frame),
        "multi_instance": inspect.getdoc(multi_instance) or "",
        "properties": {
            "index": "实例序号，从 0 开始",
            "count": "实例总数",
            "group_id": "当前多开任务分组标识，单开或未分组时为空字符串",
        },
        "Image": str(inspect.signature(Image)), "Match": str(inspect.signature(Match)),
    }
