from unittest.mock import Mock, call

import pytest

from autoflow.config.model import AppConfig, InstanceConfig
from autoflow.devices import factory
from autoflow.exceptions import DeviceConnectionError


def test_native_retries_close_before_backoff_then_fallback(monkeypatch):
    events = Mock()
    events.native.connect.side_effect = OSError("offline")
    events.adb.connect.return_value = events.adb
    monkeypatch.setattr(factory, "create_backend", events.create)
    events.create.side_effect = [events.native, events.native, events.adb]
    monkeypatch.setattr(factory.time, "sleep", events.sleep)
    config = Mock(spec=AppConfig)
    instance = InstanceConfig("demo", adb_serial="local")
    assert factory.connect_at_task_boundary(config, instance, attempts=2) == (events.adb, True)
    assert events.mock_calls == [
        call.create(config, instance, backend_name="mumu"),
        call.native.connect(), call.native.close(), call.sleep(0.25),
        call.create(config, instance, backend_name="mumu"),
        call.native.connect(), call.native.close(),
        call.create(config, instance, backend_name="adb"), call.adb.connect(),
    ]


def test_no_serial_never_attempts_adb(monkeypatch):
    create = Mock(side_effect=OSError("offline"))
    monkeypatch.setattr(factory, "create_backend", create)
    config = Mock(spec=AppConfig)
    instance = InstanceConfig("demo")
    with pytest.raises(DeviceConnectionError, match="after 1 attempts"):
        factory.connect_at_task_boundary(config, instance, attempts=1)
    create.assert_called_once_with(config, instance, backend_name="mumu")
