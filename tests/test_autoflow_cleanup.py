import json
from datetime import datetime, timezone

import pytest

from autoflow.runtime.artifact_cleanup import KEEP_LATEST_RUNS, cleanup_artifacts


@pytest.mark.parametrize('owner', ['running', 'succeeded', None])
def test_cleanup_only_removes_owned_outputs(tmp_path, owner):
    runs = tmp_path / 'runs'
    runs.mkdir()
    stream = runs / 'events-shared.jsonl'
    unrelated = runs / 'notes.jsonl'
    image = tmp_path / 'photo.png'
    for path in (stream, unrelated, image):
        path.write_bytes(b'keep')
    for i in range(KEEP_LATEST_RUNS + 1):
        data = {'run_id': f'r{i}', 'instance_id': 'demo', 'status': 'succeeded',
                'finished_at': datetime.fromtimestamp(1700000000 + i, timezone.utc).isoformat()}
        if i == 0 or (owner and i == 1):
            data['details'] = {'events_file': str(stream)}
            if i == 1:
                data['status'] = owner
        (runs / f'r{i}.json').write_text(json.dumps(data), encoding='utf8')
    if owner == 'running':
        data['run_id'] = 'extra'
        (runs / 'extra.json').write_text(json.dumps(data), encoding='utf8')
    output = tmp_path / 'demo' / 'r0'
    output.mkdir(parents=True)
    flat = tmp_path / 'r0'
    flat.mkdir()
    counts = cleanup_artifacts(tmp_path)
    assert counts['run_records'] == 1 and not output.exists()
    assert stream.exists() == bool(owner)
    assert flat.is_dir() and unrelated.is_file() and image.is_file()
