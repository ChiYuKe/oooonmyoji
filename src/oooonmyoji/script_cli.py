"""Native Python authoring commands. Device services load only for live runs."""

from __future__ import annotations

import argparse
import json
import sys
import threading
from dataclasses import replace
from pathlib import Path
from typing import TYPE_CHECKING, Any, Callable

from . import _worker_sdk_path
from .config import load_config
from autoflow.exceptions import AutomationError, ConfigError
from autoflow.runtime.records import AtomicJsonStore
from autoflow.runtime.scripts import MAX_SOURCE_BYTES, read_script
from .sdk.authoring import describe_sdk, inspect_source, list_scripts

if TYPE_CHECKING:
    from .runtime.supervisor import Supervisor


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CONFIG = PROJECT_ROOT / "config" / "config.json"
_CUDA_DLL_HANDLES: list[object] = []


def configure_windows_runtime_dlls(root: Path = PROJECT_ROOT) -> None:
    """Register bundled NVIDIA DLL directories before Paddle imports native code."""
    if sys.platform != "win32" or not hasattr(__import__("os"), "add_dll_directory"):
        return
    import os
    site = root / ".venv" / "Lib" / "site-packages" / "nvidia"
    if not site.is_dir():
        return
    for package in site.iterdir():
        directory = package / "bin"
        if directory.is_dir():
            _CUDA_DLL_HANDLES.append(os.add_dll_directory(str(directory)))


def _config_path(value: str | None) -> Path:
    if value:
        return Path(value).resolve()
    if DEFAULT_CONFIG.is_file():
        return DEFAULT_CONFIG.resolve()
    return (PROJECT_ROOT / "config" / "config.example.json").resolve()


def _print(value: Any) -> None:
    print(json.dumps(value, ensure_ascii=False, indent=2, default=str))


def _result_summary(record: dict[str, Any]) -> dict[str, Any]:
    """Return the public script result without serializing the complete step history."""
    if not isinstance(record, dict):
        return {}
    fields = ("script", "source_hash", "output", "error", "error_category", "failed_step", "error_location")
    return {key: record[key] for key in fields if record.get(key) is not None}


@_worker_sdk_path()
def run_local(
    supervisor: Supervisor,
    artifacts: Path,
    start: Callable[[str | None], str],
    events_file: Path | None,
    cancel_file: Path | None,
    *, summary: Callable[[dict[str, Any]], dict[str, Any]] = _result_summary,
) -> int:
    """Forward ordered cancellation requests and always stop the owned workers."""
    stop_monitor = threading.Event()
    monitor = None
    try:
        if cancel_file is not None:
            def monitor_cancellations() -> None:
                handled: set[str] = set()
                while not stop_monitor.is_set():
                    try:
                        requests = cancel_file.read_bytes().split(b"\n")[:-1]
                    except OSError:
                        requests = []
                    for request in requests:
                        try:
                            instance_id = json.loads(request)
                        except (ValueError, UnicodeError):
                            continue
                        if isinstance(instance_id, str) and instance_id not in handled and supervisor.cancel_instance(instance_id):
                            handled.add(instance_id)
                    stop_monitor.wait(0.1)

            monitor = threading.Thread(target=monitor_cancellations, daemon=True)
            monitor.start()
        events = str(events_file) if events_file else None
        run_id = start(events)
        record = AtomicJsonStore(artifacts / "runs" / f"{run_id}.json").read(default={})
        if isinstance(record, dict) and isinstance(record.get("runs"), list):
            _print({
                "group_id": run_id,
                "status": record.get("status"),
                "runs": [{
                    "run_id": item.get("run_id"),
                    "instance": item.get("instance"),
                    "script": item.get("script"),
                    "status": item.get("status"),
                    **summary(item.get("record", item)),
                } for item in record["runs"] if isinstance(item, dict)],
            })
        else:
            _print({"run_id": run_id, "status": record.get("status") if isinstance(record, dict) else None, **(summary(record) if isinstance(record, dict) else {})})
        return 0 if isinstance(record, dict) and record.get("status") == "succeeded" else 1
    finally:
        stop_monitor.set()
        if monitor is not None:
            monitor.join()
        supervisor.stop()


def command_list_instances(args: argparse.Namespace) -> int:
    """列出自动发现与配置合并后的运行实例。"""

    from autoflow.runtime.instances import discover_runtime_instances

    config = load_config(_config_path(args.config), devices_only=True)
    instances = discover_runtime_instances(config)
    _print({"instances": [{
        "id": instance.id,
        "backend": instance.backend,
        "mumu_index": instance.mumu_index,
        "adb_serial": instance.adb_serial,
        "display_name": instance.display_name,
    } for instance in instances]})
    return 0


def _script_root(path: Path) -> Path:
    return path.parent.parent if path.parent.name == "config" else path.parent


def command_inspect_script(args: argparse.Namespace) -> int:
    source = sys.stdin.buffer.read(MAX_SOURCE_BYTES + 1)
    if Path(args.script).name.startswith("_"):
        result = {"name": args.script, "description": "辅助模块，仅供其他脚本导入。"}
        try:
            if len(source) > MAX_SOURCE_BYTES:
                raise ValueError("模块不能超过 2 MB")
            compile(source.decode("utf-8-sig"), args.script, "exec", dont_inherit=True)
        except (SyntaxError, ValueError) as exc:
            result.update(error=str(exc), line=getattr(exc, "lineno", None), column=getattr(exc, "offset", None))
    else:
        result = inspect_source(args.script, source)
    _print(result)
    return int("error" in result)


def command_list_scripts(args: argparse.Namespace) -> int:
    scripts = list_scripts(_script_root(_config_path(args.config)))
    _print({"scripts": scripts, "api": describe_sdk()} if args.with_api else scripts)
    return int(any("error" in item for item in scripts))


def command_pack(args: argparse.Namespace) -> int:
    import zipfile
    from .sdk.migration import export_pack, import_pack

    root = _script_root(_config_path(args.config))
    try:
        if args.script:
            result = export_pack(root, args.archive, args.script)
        else:
            result = import_pack(root, args.archive, args.approval)
    except (OSError, ValueError, SyntaxError, RuntimeError, zipfile.BadZipFile) as exc:
        raise ConfigError(f"迁移失败：{exc}") from exc
    _print(result)
    return 0


def command_sdk(args: argparse.Namespace) -> int:
    _print(describe_sdk())
    return 0


def command_run_script(args: argparse.Namespace) -> int:
    config_path = _config_path(args.config)
    script = read_script(_script_root(config_path), args.script, include_modules=not args.check)
    if args.source_hash and script.file_hash != args.source_hash:
        raise ConfigError("脚本已被其他程序修改，请重新载入后再运行")
    instances = args.instance or ["mumu-0"]
    if len(instances) != len(set(instances)):
        raise ConfigError("实例不能重复")
    if args.inputs == Path("-"):
        try:
            overrides = json.loads(sys.stdin.buffer.read())
        except ValueError as exc:
            raise ConfigError("参数需要合法 JSON") from exc
        if not isinstance(overrides, dict):
            raise ConfigError("参数需要 JSON 对象")
    else:
        try:
            overrides = json.loads(args.inputs.read_text("utf-8-sig")) if args.inputs else {}
        except (OSError, ValueError) as exc:
            raise ConfigError(f"无法读取脚本参数 {exc}") from exc
        if not isinstance(overrides, dict):
            raise ConfigError("参数需要 JSON 对象")
    for pair in args.set:
        key, sep, value = pair.partition("=")
        if not sep:
            raise ConfigError("参数格式为 --set 参数名=值")
        if isinstance(script.defaults.get(key), str):
            overrides[key] = value
        else:
            try:
                overrides[key] = json.loads(value)
            except ValueError as exc:
                raise ConfigError(f"参数格式错误 {key}") from exc
    inputs = script.inputs(overrides)
    if args.check:
        _print({"script": script.relative_name, "instances": instances, "inputs": inputs})
        return 0
    configure_windows_runtime_dlls()
    if args.replay is not None:
        from contextlib import closing, redirect_stdout
        from autoflow.runtime.scripts import error_location, invoke
        from .sdk.testing import Replay

        folder = args.replay
        if not folder.is_dir() or len(instances) != 1:
            raise ConfigError("离线回放需要一个截图目录，仅支持单实例")
        frames = sorted(p for p in folder.iterdir() if p.is_file() and p.suffix.lower() == ".png")
        if not frames:
            raise ConfigError(f"回放目录中没有 PNG 截图 {folder}")
        replay = Replay(frames, root=_script_root(config_path), timeout=script.timeout_seconds)
        try:
            with redirect_stdout(sys.stderr), closing(replay):
                output = invoke(script, replay, inputs)
        except (Exception, SystemExit) as exc:
            import traceback
            _print({"status": "failed", "error": str(exc), "traceback": traceback.format_exc(limit=-8),
                    "error_location": error_location(script, exc),
                    "steps": replay.steps, "taps": replay.taps, "swipes": replay.swipes, "elapsed": replay.elapsed, "logs": replay.device.logs})
            return 1
        _print({"status": "succeeded", "output": output, "steps": replay.steps, "taps": replay.taps,
                "swipes": replay.swipes, "captures": replay.device.captures, "elapsed": replay.elapsed, "logs": replay.device.logs})
        return 0
    from autoflow.runtime.instances import ensure_runtime_instance, expand_runtime_instances
    from .runtime.supervisor import Supervisor

    config = expand_runtime_instances(load_config(config_path, devices_only=True))
    selected = []
    for name in instances:
        config = ensure_runtime_instance(config, name)
        try:
            selected.append(config.instance(name))
        except StopIteration as exc:
            raise ConfigError(f"指定实例不可用 {name}") from exc
    supervisor = Supervisor(replace(config, instances=tuple(selected)))
    return run_local(
        supervisor, config.artifact_dir,
        lambda events: supervisor.run_script(script, instances, inputs, events_file=events),
        args.events_file, args.cancel_file,
    )


def add_script_commands(subparsers: Any) -> None:
    subparsers.add_parser("list-instances").set_defaults(function=command_list_instances)
    subparsers.add_parser("script-api", help="查看当前 SDK 签名与说明").set_defaults(function=command_sdk)
    pack = subparsers.add_parser("script-pack", help="导出、预览或导入脚本迁移包")
    pack.add_argument("archive", type=Path)
    mode = pack.add_mutually_exclusive_group()
    mode.add_argument("--script")
    mode.add_argument("--approval")
    pack.set_defaults(function=command_pack)
    listing = subparsers.add_parser("list-scripts", help="只读取本地 Python 脚本签名")
    listing.add_argument("--with-api", action="store_true", help="附带当前 SDK 的补全信息")
    listing.set_defaults(function=command_list_scripts)
    inspect_script = subparsers.add_parser("inspect-script", help="从标准输入检查未保存的 Python 源码")
    inspect_script.add_argument("script")
    inspect_script.set_defaults(function=command_inspect_script)
    native = subparsers.add_parser("run-script", help="运行 scripts/ 下可信的 Python 脚本")
    native.add_argument("script", help="文件名，例如 御魂.py")
    native.add_argument("--instance", action="append", help="可重复指定，首个实例为队长")
    native.add_argument("--set", action="append", default=[], help="覆盖参数，例如 --set 轮数=10")
    mode = native.add_mutually_exclusive_group()
    mode.add_argument("--replay", type=Path, help="离线回放按文件名排序的 PNG 截图目录，不启动设备")
    mode.add_argument("--check", action="store_true", help="只检查语法、入口签名和参数，不执行脚本")
    native.add_argument("--source-hash", help="只运行指定版本的源码")
    native.add_argument("--inputs", type=Path)
    native.add_argument("--events-file", type=Path)
    native.add_argument("--cancel-file", type=Path)
    native.set_defaults(function=command_run_script)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m src.oooonmyoji", description="Python 脚本工作台")
    parser.add_argument("--config", help="设备配置 JSON 路径")
    add_script_commands(parser.add_subparsers(dest="command", required=True))
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return int(args.function(args))
    except AutomationError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
