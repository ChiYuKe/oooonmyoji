from dataclasses import replace
import subprocess
import sys
from uuid import uuid4

from autoflow.config.model import InstanceConfig
from autoflow.runtime.device_guard import DeviceGuard


def test_cross_project_adb_alias_and_release(tmp_path):
    serial = uuid4().hex
    instance = InstanceConfig('first', backend='adb', adb_serial=serial)
    guard = DeviceGuard(tmp_path / 'alpha', instance)
    probe = """from pathlib import Path
import sys
from autoflow.config.model import InstanceConfig
from autoflow.runtime.device_guard import DeviceGuard
from autoflow.devices.lock import InstanceLockError
other = DeviceGuard(Path(sys.argv[1]), InstanceConfig('alias', backend='adb', adb_serial=sys.argv[2]))
try:
    other.acquire()
except InstanceLockError:
    print('busy')
else:
    print('free')
finally:
    other.release()
"""
    def state():
        return subprocess.check_output([sys.executable, '-c', probe, str(tmp_path / 'beta'), serial],
                                       text=True, timeout=15).strip()

    guard.acquire()
    try:
        assert state() == 'busy'
        independent = DeviceGuard(tmp_path / 'beta', replace(instance, id='alias', adb_serial=serial + '2'))
        independent.acquire()
        independent.release()
    finally:
        guard.release()
    assert state() == 'free'


def test_same_mumu_index_with_distinct_names(tmp_path):
    import pytest
    from autoflow.devices.lock import InstanceLockError

    instance = InstanceConfig('first', mumu_index=uuid4().int)
    first = DeviceGuard(tmp_path / 'alpha', instance)
    other = DeviceGuard(tmp_path / 'beta', replace(instance, id='peer'))
    first.acquire()
    try:
        with pytest.raises(InstanceLockError):
            other.acquire()
    finally:
        first.release()
    other.acquire()
    other.release()
