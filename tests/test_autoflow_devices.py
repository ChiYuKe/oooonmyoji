"""Exercise driver compatibility without a running emulator or ADB server."""

import shutil
import subprocess
import sys
from pathlib import Path

import pytest

import autoflow
from autoflow.devices import adb, lock, mumu
from src.oooonmyoji.devices import adb as old_adb, lock as old_lock, mumu as old_mumu


def test_driver_exports_and_lock_contention(tmp_path: Path) -> None:
    for legacy, current in [(old_adb, adb), (old_mumu, mumu), (old_lock, lock)]:
        for name in current.__all__:
            assert getattr(legacy, name) is getattr(current, name)
    contender = lock.InstanceLock(tmp_path, 'test:1')
    with old_lock.InstanceLock(tmp_path, 'test:1') as owner:
        assert owner.path == contender.path
        with pytest.raises(old_lock.InstanceLockError):
            contender.acquire()
    with contender:
        assert contender.path.is_file()


def test_drivers_without_project(tmp_path: Path) -> None:
    shutil.copytree(Path(autoflow.__file__).parent, tmp_path / 'autoflow', ignore=shutil.ignore_patterns('__pycache__'))
    code = """
import sys
from pathlib import Path
sys.path.insert(0, '.')
from autoflow.devices.adb import AdbDevice
from autoflow.devices.lock import InstanceLock
from autoflow.devices.mumu import parse_mumu_manager_info, write_bgra_png
from autoflow.exceptions import DeviceCaptureError
with InstanceLock('locks', 'vm-7'):
    info = parse_mumu_manager_info({'vm': dict(index=7, is_android_started=True, is_process_started=True)})
    assert info[0].index == 7
    image = Path('out/frame.png')
    write_bgra_png(image, 2, 1, bytes(8))
    assert AdbDevice._png_dimensions(image.read_bytes()) == (2, 1)
    try:
        AdbDevice('offline').capture()
    except DeviceCaptureError:
        pass
    else:
        raise AssertionError('capture must require connection')
assert not any('oooonmyoji' in name for name in sys.modules)
"""
    subprocess.run([sys.executable, '-I', '-S', '-c', code], cwd=tmp_path, check=True, timeout=15)
