"""Verify the installed SDK without exposing a checkout to its interpreter."""

import subprocess


PROBE = '''
from importlib import import_module, metadata
from pathlib import Path
import sys


class RejectHost:
    def find_spec(self, fullname, path=None, target=None):
        if fullname.split('.')[0] in {'src', 'oooonmyoji', 'scripts'}:
            forbidden.add(fullname)
            raise ImportError(fullname)


forbidden = set()
sys.meta_path.insert(0, RejectHost())
dist = metadata.distribution('autoflow-device-sdk')
modules = {}
for item in dist.files or ():
    if item.suffix != '.py':
        continue
    assert item.parts[0] == 'autoflow', item
    parts = item.with_suffix('').parts
    if parts[-1] == '__init__':
        parts = parts[:-1]
    modules['.'.join(parts)] = Path(dist.locate_file(item)).resolve()
assert {'autoflow', 'autoflow.cli', 'autoflow.runtime.supervisor', 'autoflow.sdk.testing'} <= modules.keys()
for name, expected in sorted(modules.items()):
    module = import_module(name)
    assert Path(module.__file__).resolve() == expected, name
assert not forbidden, forbidden
print(len(modules), 'installed modules checked')
'''


def test_installed_modules_do_not_import_host(tmp_path, sdk_wheel_python):
    subprocess.run([sdk_wheel_python, '-I', '-c', PROBE], cwd=tmp_path, check=True, timeout=30)
