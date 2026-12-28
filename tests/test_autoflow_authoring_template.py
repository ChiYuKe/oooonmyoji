"""Exercise the shared MCP template outside the host checkout."""

import subprocess
import sys

from src.oooonmyoji.sdk.authoring import describe_sdk, inspect_source


def test_sdk_template_is_portable(tmp_path):
    sdk = describe_sdk()
    source = f"{sdk['imports']}\n\n{sdk['entry']}\n    return 轮数\n"
    checked = inspect_source('draft.py', source.encode('utf8'), {'轮数': 3})
    assert checked['inputs'] == {'轮数': 3}
    probe = source + '''
import sys
import autoflow
assert Game is autoflow.Game and Image is autoflow.Image
assert run(autoflow.Replay([{}])) == 1
assert not any(k.startswith(('src.oooonmyoji', 'src.autoflow')) for k in sys.modules)
'''
    subprocess.run([sys.executable, '-I', '-c', probe], cwd=tmp_path, check=True, timeout=20)