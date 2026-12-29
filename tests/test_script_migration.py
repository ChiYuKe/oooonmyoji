import json
import zipfile
from pathlib import Path

import pytest

from src.oooonmyoji.sdk.migration import export_pack, import_pack

ROOT = Path(__file__).resolve().parents[1]


def put(root, name, content):
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content.encode())
    return path


def fixture_pack(tmp_path):
    root = tmp_path / "工程甲"
    image = put(root, "assets/templates/关卡/挑战.png", "image")
    put(root, "assets/templates/备用.png", "alt")
    put(root, "assets/screens/demo.json", json.dumps({
        "button": {"templates": [str(image), "assets/templates/备用.png"]}
    }))
    put(root, "scripts/公用/_工具.py", 'from ._识别 import find\n')
    put(root, "scripts/公用/_识别.py", 'def find(game): game.load("demo")\n')
    put(root, "scripts/未引用.py", "raise RuntimeError()")
    source = put(root, "scripts/中文/任务.py", f'''from scripts.公用 import _工具
raise RuntimeError("不应执行")
def run(game):
    return Image({str(image)!r})
''')
    pack = tmp_path / "迁移.afpack"
    export_pack(root, pack, "中文/任务.py")
    assert root.name in source.read_text("utf8")
    return pack


def test_restore_and_redirect(tmp_path):
    pack = fixture_pack(tmp_path)
    dest = tmp_path / "工程乙"
    plan = import_pack(dest, pack)
    assert plan["added"] == 6 and not dest.exists()
    import_pack(dest, pack, plan["token"])
    assert not (dest / "scripts/未引用.py").exists()
    assert "assets/templates/关卡/挑战.png" in (dest / plan["entry"]).read_text("utf8")
    catalog = json.loads((dest / "assets/screens/demo.json").read_bytes())
    assert catalog["button"]["templates"][0] == "assets/templates/关卡/挑战.png"
    assert import_pack(dest, pack, plan["token"])["added"] == 0


def test_conflict_blocks_entire_import(tmp_path):
    pack = fixture_pack(tmp_path)
    dest = tmp_path / "dest"
    name = "assets/templates/备用.png"
    path = put(dest, name, "local")
    plan = import_pack(dest, pack)
    assert plan["conflicts"] == [name]
    with pytest.raises(ValueError):
        import_pack(dest, pack, plan["token"])
    assert path.read_bytes() == b"local" and not (dest / "scripts").exists()


@pytest.mark.parametrize("bad", ["scripts/../../escape.py", "scripts/C:evil.py", "scripts/unrelated.py",
                                "scripts/__init__.py", "assets/templates/CON.png", "assets/..\\secret.png"])
def test_invalid_members(tmp_path, bad):
    pack = fixture_pack(tmp_path)
    with zipfile.ZipFile(pack, "a") as archive:
        archive.writestr(bad, "x")
    with pytest.raises(ValueError):
        import_pack(tmp_path / "dest", pack)


def test_hash_and_missing_dependencies(tmp_path):
    pack = fixture_pack(tmp_path)
    with zipfile.ZipFile(pack) as archive:
        files = {name: archive.read(name) for name in archive.namelist()}
    files["assets/templates/备用.png"] = b"changed"
    with zipfile.ZipFile(pack, "w") as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    with pytest.raises(ValueError, match="校验"):
        import_pack(tmp_path / "dest", pack)
    (tmp_path / "工程甲/assets/templates/备用.png").unlink()
    with pytest.raises(ValueError, match="缺少依赖"):
        export_pack(tmp_path / "工程甲", pack, "中文/任务.py")


@pytest.mark.parametrize("script", ["御魂.py", "结界突破.py", "寮突破.py", "英杰试炼/源赖光/鬼兵演武.py"])
def test_shipped_scripts_round_trip(tmp_path, script):
    archive = tmp_path / "demo.afpack"
    export_pack(ROOT, archive, script)
    dest = tmp_path / "empty"
    plan = import_pack(dest, archive)
    import_pack(dest, archive, plan["token"])
    assert plan["entry"] == "scripts/" + script
    for name in plan["files"]:
        assert (dest / name).read_bytes() == (ROOT / name).read_bytes()
    if script == "御魂.py":
        assert {"scripts/_party.py", "scripts/_souls.py", "assets/screens/party.json"} <= set(plan["files"])
    if script == "寮突破.py":
        assert "assets/templates/realm/guild-percent.png" in plan["files"]

def test_module_collision_propagates_without_changing_local_scripts(tmp_path):
    pack = fixture_pack(tmp_path)
    dest = tmp_path / "dest"
    child = "scripts/公用/_识别.py"
    parent = "scripts/公用/_工具.py"
    put(dest, child, "def find(game): return 123")
    put(dest, parent, "from ._识别 import find\n")
    put(dest, "scripts/公用/_识别_2.py", "reserved = True")
    put(dest, "scripts/本地.py", "from scripts.公用 import _工具")
    before = {f: f.read_bytes() for f in dest.rglob("*.py")}
    plan = import_pack(dest, pack)
    assert plan["redirects"] == {child: "scripts/公用/_识别_3.py", parent: "scripts/公用/_工具_2.py"}
    import_pack(dest, pack, plan["token"])
    assert all(f.read_bytes() == data for f, data in before.items())
    assert "from ._识别_3 import find" in (dest / plan["redirects"][parent]).read_text("utf8")
    assert "from scripts.公用 import _工具_2 as _工具" in (dest / plan["entry"]).read_text("utf8")
    again = import_pack(dest, pack)
    assert again["redirects"] == plan["redirects"]
    assert not again["conflicts"] and again["added"] == 0


def test_redirect_import_forms_and_execute_both_versions(tmp_path):
    import subprocess
    import sys
    root = tmp_path / "source"
    dest = tmp_path / "dest"
    pack = tmp_path / "demo.afpack"
    put(root, "scripts/_common.py", "value = 2")
    put(dest, "scripts/_common.py", "value = 1")
    put(dest, "scripts/old.py", "from scripts._common import value")
    put(root, "scripts/new.py", '''import scripts._common
import scripts._common as c
from scripts import _common as other
from scripts._common import value as number
# scripts._common
label = "scripts._common"
def run(game):
    return scripts._common.value, c.value, other.value, number
''')
    export_pack(root, pack, "new.py")
    plan = import_pack(dest, pack)
    import_pack(dest, pack, plan["token"])
    assert '# scripts._common\nlabel = "scripts._common"' in (dest / plan["entry"]).read_text("utf8")
    subprocess.run([sys.executable, "-c", "from scripts import old, new; assert old.value == 1 and new.run(None) == (2,)*4"],
                   cwd=dest, check=True)


def test_stale_module_preview_rejected(tmp_path):
    pack = fixture_pack(tmp_path)
    dest = tmp_path / "dest"
    plan = import_pack(dest, pack)
    put(dest, "scripts/公用/_工具.py", "x = 4")
    with pytest.raises(ValueError, match="预览"):
        import_pack(dest, pack, plan["token"])
    assert not (dest / plan["entry"]).exists()
