from pathlib import Path
from unittest.mock import Mock

import pytest

from src.oooonmyoji.tools import tap_step as tool


@pytest.fixture
def backend(monkeypatch):
    config = Mock()
    device = Mock(width=1280, height=720)
    monkeypatch.setattr(tool, 'load_config', Mock(return_value=config))
    monkeypatch.setattr(tool, 'expand_runtime_instances', lambda cfg: cfg)
    monkeypatch.setattr(tool, 'connect_at_task_boundary', Mock(return_value=(device, False)))
    return config, device


def test_tap_step_uses_exact_instance_and_mapper(backend):
    config, device = backend
    tool.tap_step(Path('test.json'), 'mumu-3', 960, 540)
    config.instance.assert_called_once_with('mumu-3')
    tool.connect_at_task_boundary.assert_called_once_with(config, config.instance.return_value)
    device.tap.assert_called_once_with(640, 360)
    device.close.assert_called_once()


@pytest.mark.parametrize('args', [('', 0, 0), (' ', 0, 0), ('a', -1, 0), ('a', 1920, 0),
                                  ('a', 0, 1080), ('a', 1.5, 1), ('a', True, 2)])
def test_invalid_tap_never_discovers_devices(backend, args):
    with pytest.raises(ValueError):
        tool.tap_step(Path('test.json'), *args)
    tool.load_config.assert_not_called()


def test_missing_instance_cannot_redirect_a_tap(backend):
    config, _ = backend
    config.instance.side_effect = StopIteration
    with pytest.raises(ValueError, match='离线'):
        tool.tap_step(Path('test.json'), 'mumu-99', 10, 20)
    tool.connect_at_task_boundary.assert_not_called()


def test_uncertain_tap_is_not_retried(backend):
    _, device = backend
    device.tap.side_effect = RuntimeError('unknown')
    with pytest.raises(RuntimeError, match='unknown'):
        tool.tap_step(Path('test.json'), 'mumu-1', 0, 0)
    device.tap.assert_called_once_with(0, 0)
    device.close.assert_called_once()
