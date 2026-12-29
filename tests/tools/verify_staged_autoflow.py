"""Offline smoke test for staged desktop resources, including Windows spawn."""

from multiprocessing import get_context
from pathlib import Path
import sys


def check(payload: Path, project: Path) -> None:
    from importlib.metadata import distribution

    import autoflow
    from src.oooonmyoji.runtime.runner import TaskRunner
    from autoflow.runtime.runner import TaskRunner as CoreRunner

    dist = distribution('autoflow-device-sdk')
    expected = payload / 'autoflow' / '__init__.py'
    assert Path(autoflow.__file__).resolve() == expected
    assert Path(dist.locate_file('autoflow/__init__.py')).resolve() == expected
    assert issubclass(TaskRunner, CoreRunner)
    assert not any(n == 'src.autoflow' or n.startswith('src.autoflow.') for n in sys.modules)
    for stem in ('御魂', '结界突破', '寮突破', '英杰试炼/源赖光/鬼兵演武'):
        snapshot = autoflow.read_script(project, stem + '.py')
        snapshot.inputs({})
    print('verified', dist.version, '4 snapshots', flush=True)


def main() -> None:
    payload, project = (Path(arg).resolve(strict=True) for arg in sys.argv[1:])
    sys.path[:0] = [str(payload), str(project)]
    check(payload, project)
    child = get_context('spawn').Process(target=check, args=(payload, project))
    child.start()
    child.join(20)
    if child.is_alive():
        child.terminate()
        child.join()
        raise TimeoutError('staged import probe timed out')
    if child.exitcode != 0:
        raise SystemExit(child.exitcode)


if __name__ == '__main__':
    main()