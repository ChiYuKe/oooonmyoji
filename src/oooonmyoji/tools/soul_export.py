"""Desktop soul acquisition: one selected instance, newline JSON progress on stdout."""
import argparse
import json
import math
import sqlite3
import sys
import threading
import time
from collections.abc import Callable
from contextlib import closing
from pathlib import Path
from typing import Any

from ..config import load_config
from autoflow.devices.factory import resolve_adb_path
from autoflow.runtime.instances import discover_runtime_instances
from ..souls.acquisition import DEFAULT_PACKAGE, Adb, Cancelled, acquire

COOLDOWN_SECONDS = 6 * 60 * 60


def reserve_scan(root: str | Path, instance_id: str) -> None:
    """Commit before either export starts, including attempts that later fail or cancel."""
    directory = Path(root) / 'artifacts' / 'souls'
    try:
        directory.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(directory / 'cooldown.sqlite3')) as db, db:
            # Serialize the check and reservation across desktop windows/processes.
            db.execute('BEGIN IMMEDIATE')
            db.execute('CREATE TABLE IF NOT EXISTS scans (instance TEXT PRIMARY KEY, until_ts REAL NOT NULL)')
            row = db.execute('SELECT until_ts FROM scans WHERE instance = ?', (instance_id,)).fetchone()
            now = time.time()
            if row and row[0] > now:
                available = time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(math.ceil(row[0])))
                raise ValueError(f'仓库检测与御魂获取共用 6 小时冷却，本实例下次可读取时间：{available}。期间可查看本地缓存。')
            db.execute('INSERT OR REPLACE INTO scans VALUES (?, ?)', (instance_id, now + COOLDOWN_SECONDS))
    except (OSError, sqlite3.Error) as exc:
        raise ValueError('无法保存或检查冷却记录，已停止读取，请检查本地存储。') from exc


def emit(event: dict[str, object]) -> None:
    print(json.dumps(event, ensure_ascii=True, allow_nan=False), flush=True)


def main(acquirer: Callable[..., Any] = acquire, label: str = "御魂", timeout_seconds: float = 180) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", required=True)
    parser.add_argument("--instance", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    cancelled = threading.Event()
    deadline = time.monotonic() + timeout_seconds

    def listen() -> None:
        for line in sys.stdin:
            if line.strip() == "cancel": cancelled.set(); return
        cancelled.set()

    threading.Thread(target=listen, daemon=True).start()

    def check() -> None:
        if cancelled.is_set(): raise Cancelled()
        if time.monotonic() > deadline: raise ValueError(f"读取{label}超时，请稍后重试")

    def progress(message: str, completed: int | None = None, total: int | None = None) -> None:
        emit({"type": "progress", "instanceId": args.instance, "message": message,
              "completed": completed, "total": total})

    try:
        progress("正在连接所选实例")
        config = load_config(args.config, devices_only=True)
        instances = discover_runtime_instances(config)
        instance = next((item for item in instances if item.id == args.instance), None)
        if instance is None: raise ValueError("所选实例已离线，请刷新实例列表")
        if not instance.adb_serial: raise ValueError("此实例没有可用的 ADB 地址，请检查实例配置")
        adb = Adb(resolve_adb_path(config), instance.adb_serial, check)
        if ":" in instance.adb_serial:
            adb.command("connect", instance.adb_serial)
        check()
        reserve_scan(config.root_dir, instance.id)
        if acquirer is acquire:
            result = acquirer(adb, instance.package or DEFAULT_PACKAGE, instance.id, args.output, progress, icon_root=config.root_dir)
        else:
            result = acquirer(adb, instance.package or DEFAULT_PACKAGE, instance.id, args.output, progress)
        emit({"type": "result", "result": result})
    except Cancelled:
        emit({"type": "cancelled"})
    except (Exception,) as exc:
        message = str(exc) if isinstance(exc, ValueError) else "读取失败，当前客户端可能不受支持，请检查游戏和实例后重试"
        emit({"type": "error", "message": message})
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
