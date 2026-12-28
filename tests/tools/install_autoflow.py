"""Build the local SDK, then install only the host-pinned wheel offline."""

import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory


def main() -> None:
    repo = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--python', type=Path, default=Path(sys.executable), help='target virtual environment interpreter')
    args = parser.parse_args()
    target = args.python.absolute()
    pin = repo / 'config' / 'requirements' / 'autoflow.txt'
    env = dict(os.environ, PIP_NO_INDEX='1', PIP_DISABLE_PIP_VERSION_CHECK='1', PIP_CONFIG_FILE=os.devnull)
    for key in ('PIP_FIND_LINKS', 'PIP_TARGET', 'PIP_PREFIX', 'PIP_USER', 'PYTHONPATH'):
        env.pop(key, None)
    with TemporaryDirectory(prefix='autoflow-build-') as folder:
        work = Path(folder).resolve()
        source = work / 'source'
        wheels = work / 'wheels'

        def run(*cmd: str | Path) -> None:
            subprocess.run(cmd, check=True, cwd=work, env=env)

        run(target, '-I', '-c', 'import sys; sys.exit(0 if sys.prefix != sys.base_prefix else "target must be a virtual environment")')
        sdk = repo.parent / 'autoflow-device-sdk'
        shutil.copytree(sdk / 'autoflow', source / 'autoflow', ignore=shutil.ignore_patterns('__pycache__', '*.pyc'))
        shutil.copy2(sdk / 'pyproject.toml', source)
        run(sys.executable, '-I', '-m', 'pip', 'wheel', '--no-index', '--no-deps', '--no-build-isolation', '-w', wheels, source)
        run(target, '-I', '-m', 'pip', 'install', '--no-index', '--no-deps', '--force-reinstall', '--find-links', wheels, '-r', pin)
        run(target, '-I', '-c', 'import autoflow, sys; from pathlib import Path; '
            'from importlib.metadata import distribution; d = distribution("autoflow-device-sdk"); '
            'p = Path(autoflow.__file__).resolve(); '
            'assert p.is_relative_to(Path(sys.prefix).resolve()) and p == Path(d.locate_file("autoflow/__init__.py")).resolve(); '
            'print(d.version, p)')


if __name__ == '__main__':
    main()
