"""Reproducible helper imports, safe editor inputs and traceback attribution."""

import pickle
import sys
from types import ModuleType
from unittest.mock import Mock

import pytest

from src.oooonmyoji.exceptions import ConfigError
from src.oooonmyoji.runtime.scripts import error_location, invoke, read_script
from src.oooonmyoji.sdk.authoring import inspect_source, list_scripts


def test_static_imports_frozen_across_edits_but_module_globals_are_fresh(tmp_path, monkeypatch):
    scripts = tmp_path / "scripts"
    pkg = scripts / "helpers"
    pkg.mkdir(parents=True)
    (scripts / "main.py").write_text(
        "from scripts.helpers import count\ndef run(game): return count()", encoding="utf-8")
    (pkg / "__init__.py").write_text("from .counter import count", encoding="utf-8")
    helper = pkg / "counter.py"
    original = "n = 1\ndef count():\n    global n\n    n += 1\n    return n"
    helper.write_text(original, encoding="utf-8")
    (scripts / "_unused.py").write_text("raise AssertionError('never imported')", encoding="utf-8")
    host = ModuleType("scripts")
    monkeypatch.setitem(sys.modules, "scripts", host)
    first = pickle.loads(pickle.dumps(read_script(tmp_path, "main.py")))
    assert {m.name for m in first.modules} == {"scripts", "scripts.helpers", "scripts.helpers.counter"}
    helper.write_text(original.replace("n = 1", "n = 5"), encoding="utf-8")
    second = read_script(tmp_path, "main.py")
    assert first.file_hash == second.file_hash
    assert first.modules != second.modules
    for script, value in ((first, 2), (second, 6), (first, 2)):
        assert invoke(script, Mock(), {}) == value
        assert sys.modules["scripts"] is host
        assert "scripts.helpers.counter" not in sys.modules


def test_relative_helper_failure_points_at_helper_and_restores_cache(tmp_path):
    directory = tmp_path / "scripts"
    directory.mkdir()
    (directory / "main.py").write_text("from ._helper import f\ndef run(game): return f()", encoding="utf-8")
    (directory / "_helper.py").write_text("def f():\n    raise ValueError('test')", encoding="utf-8")
    first = read_script(tmp_path, "main.py")
    assert len(list_scripts(tmp_path)) == 1
    before = sys.modules.get("scripts._helper")
    with pytest.raises(ValueError, match="test") as error:
        invoke(first, Mock(), {})
    assert error_location(first, error.value) == {"file": "scripts/_helper.py", "function": "f", "line": 2}
    assert sys.modules.get("scripts._helper") is before
    (directory / "_helper.py").write_text("def f(): return 4", encoding="utf-8")
    assert invoke(read_script(tmp_path, "main.py"), Mock(), {}) == 4


@pytest.mark.parametrize("sign", [-1, 1])
def test_integer_inputs_round_trip_between_desktop_and_python(tmp_path, sign):
    high = sign * (2**53)
    source = b"def run(game, n=0): return n"
    assert "安全整数" in inspect_source("main.py", source, {"n": high})["error"]
    assert "安全整数" in inspect_source("main.py", source.replace(b"n=0", f"n={high}".encode()))["error"]
    assert inspect_source("main.py", source, {"n": high - sign})["inputs"]["n"] == high - sign
    directory = tmp_path / "scripts"
    directory.mkdir()
    (directory / "main.py").write_bytes(source)
    with pytest.raises(ConfigError, match="安全整数"):
        read_script(tmp_path, "main.py").inputs({"n": high})
