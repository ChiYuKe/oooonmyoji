import threading

from autoflow.runtime.worker import _apply_cancel_request, _remember_completed


def test_history_keeps_recent_completions_and_ignores_late_cancels():
    history = {}
    for index in range(511):
        _remember_completed(history, str(index))
    _remember_completed(history, "0")
    assert len(history) == 511
    _remember_completed(history, "511")
    assert list(history) == [str(i) for i in range(257, 511)] + ["0", "511"]
    pending = set()
    event = threading.Event()
    for run_id in history:
        _apply_cancel_request(run_id, None, event, pending, history)
    assert not pending and not event.is_set()
    _apply_cancel_request("next", None, event, pending, history)
    assert pending == {"next"}
