import autoflow as af
from autoflow import api


def test_public_exports_keep_runtime_identity(tmp_path):
    assert len(af.__all__) == len(set(af.__all__))
    for name in api.__all__:
        assert name in af.__all__
        assert getattr(af, name) is getattr(api, name)
    scripts = tmp_path / 'scripts'
    scripts.mkdir()
    (scripts / 'task.py').write_text('def run(game, *, count=1): pass', encoding='utf8')
    snapshot = af.read_script(tmp_path, 'task.py')
    assert isinstance(snapshot, af.Script)
    assert snapshot.inputs({}) == {'count': 1}
    replay = af.Replay([{}], root=tmp_path)
    assert isinstance(replay, af.Game)
    af.sync(replay, 'solo')
