from unittest.mock import Mock

import pytest

from autoflow.api import Supervisor, submit


@pytest.mark.parametrize('instances', [('one',), ('one', 'two')])
def test_submission_timeout_retry_and_cached_completion(instances):
    supervisor = Mock(spec=Supervisor)
    script = Mock()
    key = 'group-123' if len(instances) > 1 else 'script-123'
    supervisor.run_script.return_value = key
    record = {'status': 'succeeded', 'output': 42}
    supervisor.wait_for.side_effect = [TimeoutError, record]
    handle = submit(supervisor, script, instances, {'x': 1})
    assert handle.run_id == key
    supervisor.run_script.assert_called_once_with(script, list(instances), {'x': 1}, wait=False)
    with pytest.raises(TimeoutError):
        handle.wait(0.1)
    supervisor.wait_for.assert_called_once_with(key, timeout_seconds=0.1)
    supervisor.cancel.assert_not_called()
    assert handle.wait() == record
    assert handle.wait() == record
    assert supervisor.wait_for.call_count == 2
    assert not handle.cancel()
    supervisor.cancel.assert_not_called()


def test_cancel_and_completion_race():
    supervisor = Mock(spec=Supervisor)
    supervisor.run_script.return_value = 'sample'
    handle = submit(supervisor, Mock(), ['one'])
    assert handle.cancel()
    supervisor.cancel.assert_called_once_with('sample')
    supervisor.cancel.side_effect = KeyError('sample')
    assert not handle.cancel()
    supervisor.wait_for.return_value = {'status': 'cancelled'}
    assert handle.wait()['status'] == 'cancelled'


def test_reject_bare_instance_string_before_dispatch():
    supervisor = Mock(spec=Supervisor)
    with pytest.raises(TypeError):
        submit(supervisor, Mock(), 'demo')
    supervisor.run_script.assert_not_called()