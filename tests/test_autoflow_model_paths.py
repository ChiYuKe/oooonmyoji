from pathlib import Path

import pytest

from autoflow.project import ProjectPaths


def test_models_and_cache_do_not_follow_cwd(tmp_path, monkeypatch):
    projects = [ProjectPaths(tmp_path / label, Path('config.json'), Path('logs'), Path('artifacts'))
                for label in ('first', 'second')]
    monkeypatch.chdir(tmp_path)
    for paths in projects:
        assert paths.models == paths.root / 'models'
        assert paths.cache == paths.root / '.cache/autoflow'
        assert not paths.root.exists()
        for lookup in (paths.model_file, paths.cache_file):
            for unsafe in ('', '.', '../other', tmp_path / 'external'):
                with pytest.raises(ValueError):
                    lookup(unsafe)
            target = lookup('nested/sample.bin')
            target.parent.mkdir(parents=True)
            target.write_text(paths.root.name, encoding='utf8')
    monkeypatch.chdir(projects[1].root)
    for paths in projects:
        for lookup in (paths.model_file, paths.cache_file):
            assert lookup('nested/sample.bin').read_text(encoding='utf8') == paths.root.name
