"""按项目相对路径打包已保存的脚本及依赖。检查时不导入或执行脚本。"""
import ast
import hashlib
import io
import json
import os
import re
import tempfile
import tokenize
import zipfile
from collections.abc import Callable, Iterator
from pathlib import Path, PureWindowsPath
from typing import Any

MAX_FILES = 2048
MAX_TOTAL = 128 << 20
MANIFEST = "manifest.json"


def check_name(name: str) -> None:
    if not isinstance(name, str) or len(name) > 512 or any(
        not part or part.startswith(".") or part.endswith((" ", ".")) or PureWindowsPath(part).is_reserved()
        or re.search(r'[\\:*?"<>|\x00-\x1f]', part) for part in name.split("/")
    ):
        raise ValueError(f"不安全的路径：{name}")
    if name.startswith("scripts/") and name.endswith(".py") and not Path(name).name.startswith("__"):
        return
    if re.fullmatch(r"assets/screens/[\w-]+\.json", name):
        return
    if name.startswith("assets/") and Path(name).suffix.lower() in {".png", ".jpg", ".jpeg", ".webp", ".bmp"}:
        return
    raise ValueError(f"不支持的文件：{name}")


def local(root: Path, name: str) -> Path:
    check_name(name)
    path = root
    for part in name.split("/"):
        path /= part
        if path.is_symlink() or getattr(path, "is_junction", lambda: False)() or path.resolve() != path:
            raise ValueError(f"不能迁移链接：{name}")
    return path


def portable(root: Path, name: str, data: bytes) -> bytes:
    """只在包内重写本项目的绝对素材路径，不修改源文件。"""
    if not name.endswith((".json", ".py")):
        return data

    def relative(value: Any) -> Any:
        if not isinstance(value, str):
            return value
        path = Path(value)
        if path.is_absolute() and path.is_relative_to(root / "assets"):
            return path.relative_to(root).as_posix()
        return value

    if name.endswith(".json"):
        catalog = json.loads(data.decode("utf-8-sig"))
        if not isinstance(catalog, dict):
            raise ValueError(f"无效的画面配置：{name}")
        changed = False
        for item in catalog.values():
            if not isinstance(item, dict):
                continue
            for key in ("template", "templates"):
                old = item.get(key)
                new = [relative(v) for v in old] if isinstance(old, list) else relative(old)
                if new != old:
                    item[key] = new
                    changed = True
        return json.dumps(catalog, ensure_ascii=False, indent=2).encode() if changed else data

    tokens = []
    changed = False
    for token in tokenize.tokenize(io.BytesIO(data).readline):
        if token.type == tokenize.STRING and "assets" in token.string.lower():
            literal = ast.parse(token.string, mode="eval").body
            if isinstance(literal, ast.Constant) and isinstance(literal.value, str):
                new = relative(literal.value)
                if new != literal.value:
                    token = token._replace(string=repr(new))
                    changed = True
        tokens.append(token)
    if not changed:
        return data
    result = tokenize.untokenize(tokens)
    return result.encode("utf-8") if isinstance(result, str) else bytes(result)


def import_base(name: str, node: ast.ImportFrom) -> str:
    base = (node.module or "").replace(".", "/")
    if node.level:
        parent = name.split("/")[:-node.level]
        if not parent:
            raise ValueError(f"相对导入超出脚本目录：{name}")
        base = "/".join(parent + ([base] if base else []))
    return base


def dependencies(name: str, data: bytes, exists: Callable[[str], bool]) -> Iterator[str]:
    if name.endswith(".json"):
        catalog = json.loads(data.decode("utf-8-sig"))
        if not isinstance(catalog, dict):
            raise ValueError(f"无效的画面配置：{name}")
        for item in catalog.values():
            if not isinstance(item, dict) or ("templates" in item) == ("template" in item):
                raise ValueError(f"无效的模板配置：{name}")
            files = item["templates"] if "templates" in item else [item["template"]]
            if not isinstance(files, list) or not files or not all(isinstance(f, str) and f.startswith("assets/") for f in files):
                raise ValueError(f"模板必须使用项目相对路径：{name}")
            yield from files
    if not name.endswith(".py"):
        return
    tree = ast.parse(data.decode("utf-8-sig"), name)
    compile(tree, name, "exec")
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            value = node.value.replace("\\", "/")
            if Path(value).is_absolute() and Path(value).suffix.lower() in {".png", ".jpg", ".jpeg", ".webp", ".bmp"}:
                raise ValueError(f"{name} 引用了项目以外的绝对图片路径")
            if value.startswith("assets/") and Path(value).suffix:
                yield value
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "load":
            if isinstance(node.func.value, ast.Name) and node.func.value.id in {"np", "numpy", "json", "pickle"}:
                continue
            arg = node.args[0] if node.args else next((kw.value for kw in node.keywords if kw.arg == "catalog"), None)
            if isinstance(arg, ast.Constant) and isinstance(arg.value, str) and arg.value.replace("-", "_").isidentifier():
                yield f"assets/screens/{arg.value}.json"
            elif isinstance(node.func.value, ast.Name) and node.func.value.id == "game":
                raise ValueError(f"{name} 第 {node.lineno} 行的画面库名称需要使用字符串常量")
        elif isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name.startswith("scripts."):
                    yield alias.name.replace(".", "/") + ".py"
        elif isinstance(node, ast.ImportFrom):
            base = import_base(name, node)
            if base == "scripts" or base.startswith("scripts/"):
                if base != "scripts" and exists(base + ".py"):
                    yield base + ".py"
                else:
                    for alias in node.names:
                        if alias.name == "*":
                            raise ValueError(f"不能确定通配符导入的依赖：{name}")
                        yield f"{base}/{alias.name}.py"


def collect(entry: str, read: Callable[[str, int], bytes], exists: Callable[[str], bool]) -> dict[str, bytes]:
    if not isinstance(entry, str) or not entry.startswith("scripts/") or not entry.endswith(".py"):
        raise ValueError("入口必须是 scripts 目录下的脚本")
    files: dict[str, bytes] = {}
    seen: set[str] = set()
    pending = [entry]
    total = 0
    while pending:
        name = pending.pop()
        check_name(name)
        if name in files:
            continue
        if name.casefold() in seen or len(files) >= MAX_FILES:
            raise ValueError(f"路径重复或文件过多：{name}")
        seen.add(name.casefold())
        limit = min((2 if name.endswith((".py", ".json")) else 32) << 20, MAX_TOTAL - total)
        data = read(name, limit)
        if len(data) > limit:
            raise ValueError(f"文件或迁移包过大：{name}")
        total += len(data)
        files[name] = data
        pending.extend(dependencies(name, data, exists))
    return files


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def summary(entry: str, files: dict[str, bytes]) -> dict[str, Any]:
    return {"entry": entry, "files": sorted(files), "size": sum(map(len, files.values()))}


def export_pack(root: Path, archive: Path, script: str) -> dict[str, Any]:
    root = root.resolve()
    entry = "scripts/" + script

    def read(name: str, limit: int) -> bytes:
        path = local(root, name)
        if not path.is_file():
            raise ValueError(f"缺少依赖：{name}")
        with path.open("rb") as source:
            data = source.read(limit + 1)
        return portable(root, name, data) if len(data) <= limit else data

    files = collect(entry, read, lambda key: local(root, key).is_file())
    manifest = {"format": "AutoFlow", "version": 1, "entry": entry,
                "files": {k: digest(v) for k, v in files.items()}}
    if archive.suffix.lower() != ".afpack":
        raise ValueError("请使用 .afpack 扩展名")
    with tempfile.NamedTemporaryFile(dir=archive.parent, delete=False) as tmp:
        staging = Path(tmp.name)
    try:
        with zipfile.ZipFile(staging, "w", zipfile.ZIP_DEFLATED) as output:
            output.writestr(MANIFEST, json.dumps(manifest, ensure_ascii=False))
            for name, data in files.items():
                output.writestr(name, data)
        os.replace(staging, archive)
    finally:
        staging.unlink(missing_ok=True)
    return summary(entry, files)


def rewrite_imports(name: str, data: bytes, redirects: dict[str, str]) -> bytes:
    """只改写导入语句和模块限定名，保留注释、字符串和原有局部名称。"""
    if not redirects or not name.endswith(".py"):
        return data
    source = data.decode("utf-8-sig")
    lines = source.encode().splitlines(keepends=True)
    offsets = [len(data) - len(source.encode())]
    for line in lines:
        offsets.append(offsets[-1] + len(line))
    edits: dict[tuple[int, int], bytes] = {}

    def replace(node: ast.AST, value: str) -> None:
        lineno = getattr(node, "lineno")
        col_offset = getattr(node, "col_offset")
        end_lineno = getattr(node, "end_lineno")
        end_col_offset = getattr(node, "end_col_offset")
        start = offsets[lineno - 1] + col_offset
        end = offsets[end_lineno - 1] + end_col_offset
        edits[start, end] = value.encode()

    for node in ast.walk(ast.parse(source, name)):
        if isinstance(node, ast.ImportFrom):
            base = import_base(name, node)
            if base + ".py" in redirects:
                module = (node.module or "").split(".")
                module[-1] = Path(redirects[base + ".py"]).stem
                start = offsets[node.lineno - 1] + node.col_offset
                end = offsets[node.names[0].lineno - 1] + node.names[0].col_offset
                prefix = data[start:end]
                match = re.search(rb"\bimport\b", prefix)
                if not match:
                    raise ValueError(f"无法重定向 {name} 第 {node.lineno} 行")
                edits[start, start + match.start()] = ("from " + "." * node.level + ".".join(module) + " ").encode()
            else:
                for alias in node.names:
                    target = redirects.get(f"{base}/{alias.name}.py")
                    if target:
                        replace(alias, f"{Path(target).stem} as {alias.asname or alias.name}")
        elif isinstance(node, ast.Import):
            for alias in node.names:
                target = redirects.get(alias.name.replace(".", "/") + ".py")
                if target:
                    replace(alias, target[:-3].replace("/", ".") + (" as " + alias.asname if alias.asname else ""))
        elif isinstance(node, ast.Attribute):
            parts: list[str] = []
            current: ast.expr = node
            while isinstance(current, ast.Attribute):
                parts.append(current.attr)
                current = current.value
            if isinstance(current, ast.Name) and current.id == "scripts":
                target = redirects.get("scripts/" + "/".join(reversed(parts)) + ".py")
                if target:
                    replace(node, target[:-3].replace("/", "."))
    for (start, end), replacement in sorted(edits.items(), reverse=True):
        data = data[:start] + replacement + data[end:]
    if edits:
        compile(data.decode("utf-8-sig"), name, "exec")
    return data


def redirect_modules(root: Path, files: dict[str, bytes]) -> tuple[dict[str, bytes], dict[str, str]]:
    # 先传播依赖变化，再检查编号副本。这样再次导入时仍可复用上次生成的整个依赖链。
    redirects: dict[str, str] = {}
    reserved = {name.casefold() for name in files}
    modules = sorted(n for n in files if n.endswith(".py") and Path(n).name.startswith("_"))
    numbers: dict[str, int] = {}
    imports = {n: set(dependencies(n, files[n], files.__contains__)) for n in modules}

    def occupied(name: str, data: bytes) -> bool:
        path = local(root, name)
        return path.with_suffix("").is_dir() or (path.exists() and (
            not path.is_file() or path.stat().st_size != len(data) or path.read_bytes() != data))

    def advance(name: str) -> None:
        number = numbers.get(name, 1)
        while True:
            number += 1
            candidate = f"{name[:-3]}_{number}.py"
            if candidate.casefold() not in reserved:
                break
        numbers[name] = number
        reserved.add(candidate.casefold())
        redirects[name] = candidate

    for _ in range(MAX_FILES):
        changed = [n for n in modules if n not in redirects and occupied(n, rewrite_imports(n, files[n], redirects))]
        if not changed:
            changed = [n for n, dest in redirects.items() if occupied(dest, rewrite_imports(n, files[n], redirects))]
            if len(changed) > 1:
                # 优先解决被引用模块的编号冲突，避免上层模块因临时引用而跳过可复用的副本。
                blocked = set(changed)
                changed = [n for n in changed if imports[n].isdisjoint(blocked)] or changed[:1]
        if not changed:
            return {redirects.get(n, n): rewrite_imports(n, data, redirects) for n, data in files.items()}, redirects
        for name in changed:
            advance(name)
    raise ValueError("无法为冲突模块分配可用名称")




def import_pack(root: Path, archive: Path, approval: str | None = None) -> dict[str, Any]:
    root = root.resolve()
    if archive.stat().st_size > MAX_TOTAL + (4 << 20):
        raise ValueError("迁移包过大")
    with zipfile.ZipFile(archive) as package:
        names = package.namelist()
        if (len(names) > MAX_FILES + 1 or len(set(names)) != len(names) or MANIFEST not in names
                or package.getinfo(MANIFEST).file_size > 2 << 20):
            raise ValueError("迁移包清单缺失、过大或文件重复")
        raw = package.read(MANIFEST)
        manifest = json.loads(raw)
        if not isinstance(manifest, dict) or manifest.get("format") != "AutoFlow" or manifest.get("version") != 1:
            raise ValueError("不支持的迁移包版本")
        for name in names:
            if name != MANIFEST:
                check_name(name)
        entry = manifest.get("entry")
        if not isinstance(entry, str):
            raise ValueError("迁移包缺少入口定义")

        def read(name: str, limit: int) -> bytes:
            if name not in names:
                raise ValueError(f"迁移包缺少依赖：{name}")
            if package.getinfo(name).file_size > limit:
                raise ValueError(f"文件或迁移包过大：{name}")
            with package.open(name) as source:
                return source.read(limit + 1)

        files = collect(entry, read, names.__contains__)
        if len(files) + 1 != len(names) or manifest.get("files") != {k: digest(v) for k, v in files.items()}:
            raise ValueError("文件校验失败，或包含未引用的文件")
    files, redirects = redirect_modules(root, files)
    entry = redirects.get(entry, entry)
    token = digest(raw + json.dumps(redirects, sort_keys=True).encode())
    conflicts, pending = [], []
    for name, data in files.items():
        path = local(root, name)
        if not path.exists():
            pending.append(name)
        elif not path.is_file() or path.stat().st_size != len(data) or path.read_bytes() != data:
            conflicts.append(name)
    result = dict(summary(entry, files), conflicts=conflicts, added=len(pending), token=token, redirects=redirects)
    if approval is None:
        return result
    if approval != token or conflicts:
        raise ValueError("迁移包或本地文件已变化，请重新预览")
    created = []
    try:
        # 入口最后写入，已存在的文件永不覆盖。
        for name in reversed(pending):
            path = local(root, name)
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("xb") as output:
                created.append(path)
                output.write(files[name])
    except Exception:
        for path in reversed(created):
            path.unlink(missing_ok=True)
        raise
    return result
