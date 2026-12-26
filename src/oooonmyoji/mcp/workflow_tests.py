"""Manage runs of the desktop node-testing subprocess over its JSONL protocol."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
from collections import deque
from pathlib import Path
from typing import Any
from uuid import uuid4

from .files import FileError
from .runs import terminate_process_tree


class WorkflowTests:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._tests: dict[str, dict[str, Any]] = {}

    def start(self, config: Path, root: Path, request: dict[str, Any], timeout_seconds: int) -> dict[str, Any]:
        if not 5 <= timeout_seconds <= 3600:
            raise FileError("invalid_timeout", "test timeout must be 5–3600 seconds")
        with self._lock:
            if any(item["process"].poll() is None for item in self._tests.values()):
                raise FileError("test_busy", "a node test is already running")
            if len(self._tests) >= 20:
                del self._tests[next(iter(self._tests))]
            test_id = uuid4().hex
            source_root = str(Path(__file__).resolve().parents[3])
            python_path = os.pathsep.join(filter(None, (source_root, os.environ.get("PYTHONPATH"))))
            process = subprocess.Popen(
                [sys.executable, "-X", "utf8", "-m", "src.oooonmyoji.tools.workflow_test", "--config", str(config)],
                cwd=root, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                encoding="utf-8", text=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                start_new_session=os.name != "nt",
                env={**os.environ, "PYTHONPATH": python_path},
            )
            timer = threading.Timer(timeout_seconds, self._expire, args=(test_id,))
            timer.daemon = True
            self._tests[test_id] = {
                "process": process, "events": deque(maxlen=30), "status": "starting",
                "timer": timer, "mode": request["mode"], "cursor": 0,
            }
            threading.Thread(target=self._collect, args=(test_id, process), daemon=True).start()
            timer.start()
            try:
                self._send(process, request)
            except OSError:
                terminate_process_tree(process)
                raise
            return {"ok": True, "test_id": test_id, "status": "starting"}

    @staticmethod
    def _send(process: subprocess.Popen[str], request: dict[str, Any]) -> None:
        if process.stdin is None:
            raise OSError("test command pipe is unavailable")
        process.stdin.write(json.dumps(request, ensure_ascii=False) + "\n")
        process.stdin.flush()

    def _collect(self, test_id: str, process: subprocess.Popen[str]) -> None:
        assert process.stdout is not None
        with process.stdout:
            for line in process.stdout:
                try:
                    event = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(event, dict):
                    continue
                kind = event.get("type")
                for key in ("image", "before_image"):
                    event.pop(key, None)
                with self._lock:
                    item = self._tests.get(test_id)
                    if item is None:
                        continue
                    item["cursor"] += 1
                    item["events"].append({"cursor": item["cursor"], **event})
                    if kind == "started":
                        item.update(status="running", can_pause=event.get("canPause"))
                    elif kind == "paused":
                        item["status"] = "paused"
                    elif kind in {"resumed", "node_started"} and item["status"] == "paused":
                        item["status"] = "running"
                    elif kind == "finished":
                        item["result"] = event
        return_code = process.wait()
        if process.stdin is not None:
            process.stdin.close()
        with self._lock:
            item = self._tests.get(test_id)
            if item is None:
                return
            item["timer"].cancel()
            result = item.get("result", {})
            summary = result.get("summary", {})
            if item.get("expired"):
                item["status"] = "timed_out"
            elif result.get("stopped"):
                item["status"] = "stopped"
            elif return_code or not result or result.get("error") or summary.get("failures"):
                item["status"] = "failed"
            else:
                item["status"] = "finished"
            if not result:
                item["result"] = {"error": f"node test exited without a result ({return_code})"}

    def _item(self, test_id: str) -> dict[str, Any]:
        item = self._tests.get(test_id)
        if item is None:
            raise FileError("test_not_found", "unknown test ID for this MCP session")
        return item

    def status(self, test_id: str, after: int) -> dict[str, Any]:
        with self._lock:
            item = self._item(test_id)
            events = item["events"]
            return {"ok": True, "test_id": test_id, "status": item["status"], "mode": item["mode"],
                    "cursor": item["cursor"], "can_pause": item.get("can_pause"),
                    "events": [event for event in events if event["cursor"] > after],
                    "events_dropped": bool(events and events[0]["cursor"] > after + 1),
                    "result": item.get("result")}

    def command(self, test_id: str, command: str) -> dict[str, Any]:
        if command not in {"pause", "step", "continue", "stop"}:
            raise FileError("invalid_command", "use pause, step, continue or stop")
        with self._lock:
            item = self._item(test_id)
            process = item["process"]
            if process.poll() is not None:
                raise FileError("test_finished", "the node test has ended")
            if command != "stop" and item.get("can_pause") is False:
                raise FileError("unsupported_command", "parallel tests only support stop")
            self._send(process, {"command": command})
            if command == "stop":
                timer = threading.Timer(5, terminate_process_tree, args=(process,))
                timer.daemon = True
                timer.start()
            return {"ok": True, "test_id": test_id, "command": command}

    def _expire(self, test_id: str) -> None:
        with self._lock:
            item = self._tests.get(test_id)
            if item is None or item["process"].poll() is not None:
                return
            item["expired"] = True
        try:
            self.command(test_id, "stop")
        except (OSError, FileError):
            terminate_process_tree(item["process"])

    def close(self) -> None:
        with self._lock:
            tests = list(self._tests.values())
        for item in tests:
            item["timer"].cancel()
            process = item["process"]
            if process.poll() is not None:
                continue
            try:
                self._send(process, {"command": "stop"})
                process.wait(timeout=5)
            except (OSError, subprocess.TimeoutExpired):
                terminate_process_tree(process)
