import queue
from types import SimpleNamespace

import pytest

from src.oooonmyoji.exceptions import CancelledError
from src.oooonmyoji.sdk.barrier import sync
from src.oooonmyoji.sdk.testing import Replay


def test_sync_solo_replay_and_validation():
    game = Replay([{}])
    assert sync(game, '队' * 40, 300) is None
    for name, seconds in [('  ', 1), ('队' * 41, 1), ('队', 0), ('队', 301), ('队', float('nan')), ('队', True)]:
        with pytest.raises(ValueError):
            sync(game, name, seconds)


def test_sync_cancel_while_waiting_notifies_supervisor():
    requests = queue.Queue()
    responses = queue.Queue()
    responses.put({'id': 'late-reply'})

    def check():
        if responses.empty():
            raise CancelledError('cancelled')

    context = SimpleNamespace(run_id='worker', barrier_queues=(requests, responses))
    with pytest.raises(CancelledError):
        sync(SimpleNamespace(count=2, context=context, check=check), '出发', 1)
    event = requests.get_nowait()
    assert event['name'] == '出发'
    assert requests.get_nowait() == {**event, 'abort': True}
