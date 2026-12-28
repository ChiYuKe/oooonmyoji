import json
from unittest.mock import MagicMock, Mock

import pytest

from autoflow import cli
from .test_autoflow_runner import setup_job


@pytest.mark.parametrize('status,code', [('succeeded', 0), ('failed', 1)])
def test_device_listing_and_explicit_dispatch(tmp_path, monkeypatch, capsys, status, code):
    config, _ = setup_job(tmp_path)
    load = Mock(return_value=config)
    manager = MagicMock()
    discovery = Mock(return_value=config.instances)
    monkeypatch.setattr(cli, 'load_config', load)
    monkeypatch.setattr(cli, 'Supervisor', manager)
    monkeypatch.setattr(cli, 'discover_runtime_instances', discovery)
    base = ['--root', str(tmp_path)]
    assert cli.main(base + ['devices']) == 0
    assert json.loads(capsys.readouterr().out)['devices'][0]['id'] == 'demo'
    discovery.assert_not_called()
    load.assert_called_once_with(tmp_path / 'config/config.json', devices_only=True)
    assert cli.main(base + ['devices', '--discover']) == 0
    discovery.assert_called_once_with(config)
    run = base + ['run', 'demo.py', '--instance']
    assert cli.main(run + ['missing']) == 1
    assert cli.main(run + ['demo', '--instance', 'demo']) == 1
    manager.assert_not_called()
    capsys.readouterr()
    supervisor = manager.return_value.__enter__.return_value
    supervisor.run_script.return_value = 'job'
    supervisor.wait_for.return_value = {'status': status}
    assert cli.main(run + ['demo']) == code
    assert json.loads(capsys.readouterr().out)['status'] == status
    supervisor.wait_for.assert_called_once_with('job', timeout_seconds=None)
    manager.return_value.__exit__.assert_called_once()
