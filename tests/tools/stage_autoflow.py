"""Stage the pinned SDK beside desktop resources, independently of CPU/GPU archives."""

import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory


CHECK = '''
from importlib.metadata import distributions
from pathlib import Path
import sys
root = Path(sys.argv[1]).resolve()
packages = [d for d in distributions(path=[str(root)]) if d.name == 'autoflow-device-sdk']
if len(packages) != 1 or packages[0].version != sys.argv[2]:
    raise SystemExit('Missing or incompatible AutoFlow distribution')
sys.path.insert(0, str(root))
import autoflow
if Path(autoflow.__file__).resolve() != root / 'autoflow' / '__init__.py':
    raise SystemExit('Unexpected AutoFlow import location')
autoflow.sync(autoflow.Replay([{}]), 'solo')
print('Desktop SDK verified:', packages[0].version)
'''


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('destination', type=Path, help='new dedicated Python import directory')
    parser.add_argument('--verify-only', action='store_true')
    args = parser.parse_args()
    repo = Path(__file__).resolve().parents[2]
    dest = args.destination.absolute()
    pin = repo / 'config/requirements/autoflow.txt'

    # Resolve the requirement with pip, then verify against the local SDK release.
    import tomllib
    sdk = repo.parent / 'autoflow-device-sdk'
    project = tomllib.loads((sdk / 'pyproject.toml').read_text(encoding='utf8'))['project']
    expected = project['version']
    if project['name'] != 'autoflow-device-sdk' or f'autoflow-device-sdk=={expected}' not in pin.read_text(encoding='utf8').splitlines():
        raise SystemExit('Host pin does not match the SDK release')

    def verify(folder: Path) -> None:
        subprocess.run([sys.executable, '-I', '-S', '-B', '-c', CHECK, str(folder), expected], check=True)

    if args.verify_only:
        verify(dest)
        return
    if dest.exists() or dest.is_symlink():
        raise SystemExit('Refusing to overwrite an existing destination')
    dest.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=dest.parent) as temp:
        work = Path(temp)
        source = work / 'source'
        staged = work / 'staged'
        shutil.copytree(sdk / 'autoflow', source / 'autoflow', ignore=shutil.ignore_patterns('__pycache__', '*.pyc'))
        shutil.copy2(sdk / 'pyproject.toml', source)
        env = {k: v for k, v in os.environ.items() if not k.upper().startswith('PIP_')}
        env['PIP_CONFIG_FILE'] = os.devnull
        pip = [sys.executable, '-I', '-m', 'pip', '--disable-pip-version-check']
        subprocess.run([*pip, 'wheel', '--no-index', '--no-deps', '--no-build-isolation', '-w', work, source],
                       check=True, cwd=work, env=env)
        subprocess.run([*pip, 'install', '--no-index', '--no-deps', '--no-compile', '--target', staged,
                        '--find-links', work, '-r', pin], check=True, cwd=work, env=env)
        output = work / 'payload'
        output.mkdir()
        shutil.copytree(staged / 'autoflow', output / 'autoflow')
        info, = staged.glob('autoflow_device_sdk-*.dist-info')
        shutil.copytree(info, output / info.name)
        verify(output)
        if dest.exists() or dest.is_symlink():
            raise SystemExit('Destination appeared during build')
        output.rename(dest)


if __name__ == '__main__':
    main()
