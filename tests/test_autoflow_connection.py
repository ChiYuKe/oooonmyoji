from dataclasses import replace
from unittest.mock import Mock
from uuid import uuid4

import pytest

from autoflow import connect_device, connection
from autoflow.devices.lock import InstanceLockError
from autoflow.exceptions import ConfigError
from .test_autoflow_runner import setup_job


@pytest.mark.parametrize('failure', ['connect', 'body', 'close'])
def test_connection_releases_after_failure(tmp_path, monkeypatch, failure):
    config, _ = setup_job(tmp_path)
    instance = replace(config.instances[0], backend='adb', adb_serial=uuid4().hex)
    config = replace(config, instances=(instance,))
    device = Mock()
    factory = Mock(return_value=(device, True))
    monkeypatch.setattr(connection, 'connect_at_task_boundary', factory)
    if failure == 'connect':
        factory.side_effect = OSError('connect')
    if failure == 'close':
        device.close.side_effect = OSError('close')
    with pytest.raises(OSError, match=failure):
        with connect_device(config, instance.id) as backend:
            assert backend is device
            with pytest.raises(InstanceLockError):
                with connect_device(config, instance.id):
                    pytest.fail('double ownership')
            if failure == 'body':
                raise OSError('body')
    assert factory.call_count == 1
    assert device.close.call_count == int(failure != 'connect')
    factory.side_effect = device.close.side_effect = None
    device.reset_mock()
    with connect_device(config, instance.id) as backend:
        assert backend is device
    device.close.assert_called_once_with()


def test_invalid_instance_never_opens(tmp_path, monkeypatch):
    config, _ = setup_job(tmp_path)
    config = replace(config, instances=(replace(config.instances[0], enabled=False),))
    factory = Mock()
    monkeypatch.setattr(connection, 'connect_at_task_boundary', factory)
    for name in ('missing', 'demo'):
        with pytest.raises(ConfigError):
            with connect_device(config, name):
                pytest.fail('unexpected connection')
    factory.assert_not_called()
