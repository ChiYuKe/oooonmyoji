"""The SDK, MCP and the editor share the installed Python contract."""

from hashlib import sha256

import pytest
from mcp.server import MCPServer

from autoflow.exceptions import ConfigError
from src.oooonmyoji.mcp.approval import ApprovalBroker, MODE_ALLOW, MODE_DENY
from src.oooonmyoji.mcp.script_tools import register_script_tools
from src.oooonmyoji.sdk.authoring import describe_sdk, inspect_source


def test_sdk_introspection_and_json_numbers():
    api = describe_sdk()
    for group in ("Game", "Frame"):
        for name, item in api[group].items():
            assert any("一" <= char <= "鿿" for char in item["doc"]), name
    assert 'until' in api['Game']['click']['signature']
    assert 'target' in api['Frame']['find']['signature']
    assert not any(name.startswith('_') for name in api['Game'])
    source = b'raise AssertionError()\ndef run(game, n=2, *, delay=1.0): pass'
    result = inspect_source("probe.py", source, {"delay": 3})
    assert result["types"] == {"n": "int", "delay": "float"}
    assert type(result["inputs"]["delay"]) is float
    assert "error" in inspect_source("probe.py", source, {"n": True})
    assert "error" in inspect_source("probe.py", source, {"delay": True})


@pytest.mark.parametrize("source", [
    "async def run(game): pass",
    "def run(game, count): pass",
    "def run(game, count=int('3')): pass",
    "def run(game, *, val): pass",
])
def test_invalid_entry_has_line(source):
    result = inspect_source("probe.py", ("\n\n" + source).encode())
    assert result["line"] == 3 and result["error"]


def test_script_mcp_gates_revisions_and_backups(tmp_path):
    server = MCPServer("test")
    broker = ApprovalBroker(tmp_path, mode=MODE_DENY)
    register_script_tools(server, lambda: broker)

    def call(tool, *args):
        return server._tool_manager.get_tool(tool).fn(*args)

    name = "演示.py"
    source = 'raise AssertionError()\ndef run(game, 轮数=1): pass'
    assert call("check_python_script", source)["defaults"] == {"轮数": 1}
    assert call("save_python_script", name, source)["approved"] is False
    assert call("list_python_scripts")["approved"] is False
    assert not (tmp_path / "scripts").exists()
    broker = ApprovalBroker(tmp_path, mode=MODE_ALLOW)
    for bad_name in ["../file.py", "_hidden.py", "a.py:alt.py", "COM1.py", "x.owf"]:
        with pytest.raises(ConfigError):
            call("save_python_script", bad_name, source)
    assert not call("save_python_script", name, "raise Exception()")["ok"]
    saved = call("save_python_script", name, source)
    assert saved["hash"] == sha256(source.encode()).hexdigest()
    assert call("list_python_scripts")["scripts"][0]["hash"] == saved["hash"]
    assert call("read_python_script", name)["source"] == source
    assert not call("save_python_script", name, source)["ok"]
    lock = tmp_path / "scripts" / f".{name}.lock"
    lock.mkdir()
    assert call("save_python_script", name, source + "\n", saved["hash"])["code"] == "file_busy"
    lock.rmdir()
    updated = call("save_python_script", name, source + "\n", saved["hash"])
    assert (tmp_path / updated["backup"]).read_text("utf8") == source
    assert call("save_python_script", name, source, saved["hash"])["code"] == "file_changed"
    assert call("read_python_script", name)["hash"] == updated["hash"]


@pytest.mark.parametrize('recreate', [False, True])
def test_script_parent_changed_during_approval(tmp_path, monkeypatch, recreate):
    server = MCPServer('test')
    broker = ApprovalBroker(tmp_path, mode=MODE_ALLOW)
    register_script_tools(server, lambda: broker)
    parent = tmp_path / 'scripts/before'
    parent.mkdir(parents=True)
    request = broker.request

    def move(**kwargs):
        assert not (tmp_path / '.scripts-write.lock').exists()
        parent.rename(parent.with_name('after'))
        if recreate:
            parent.mkdir()
        return request(**kwargs)

    monkeypatch.setattr(broker, 'request', move)
    save = server._tool_manager.get_tool('save_python_script').fn
    assert save('before/new/task.py', 'def run(game): pass')['code'] == 'file_changed'
    assert not (parent / 'new').exists()
    assert not (tmp_path / '.scripts-write.lock').exists()


def test_script_project_lock_covers_generic_writes_and_deletes(tmp_path):
    from src.oooonmyoji.mcp.files import FileError, ProjectFiles

    files = ProjectFiles(tmp_path)
    lock = tmp_path / '.scripts-write.lock'
    lock.mkdir()
    for action in (lambda: files.write_text('scripts/a.py', 'a'), lambda: files.delete('scripts/a.py')):
        with pytest.raises(FileError) as error:
            action()
        assert error.value.code == 'file_busy'
    assert files.write_text('notes.txt', 'ok')['ok']
    assert lock.is_dir() and not (tmp_path / 'scripts').exists()
