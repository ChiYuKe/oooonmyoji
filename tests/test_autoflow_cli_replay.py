import json

from autoflow.cli import main


def test_replay_without_device_config(tmp_path, capsys):
    folder = tmp_path / 'scripts'
    folder.mkdir()
    (folder / 'demo.py').write_text('def run(game, *, value=2): return value', encoding='utf8')
    frames = tmp_path / 'frames.json'
    args = ['--root', str(tmp_path), 'replay', 'demo.py', '--frames', 'frames.json', '--inputs', '{"value":7}']
    frames.write_text('[{"button":[12,34]}]', encoding='utf8')
    assert main(args) == 0
    assert json.loads(capsys.readouterr().out)['output'] == 7
    frames.write_text('[{"bad":[true,34]}]', encoding='utf8')
    assert main(args) == 1
    assert 'invalid point' in json.loads(capsys.readouterr().err)['error']
