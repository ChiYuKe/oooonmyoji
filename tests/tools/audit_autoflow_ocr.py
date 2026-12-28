"""Report active OCR dependencies without importing native inference libraries."""

from importlib import metadata
from importlib.util import find_spec

from packaging.requirements import Requirement
from packaging.utils import canonicalize_name


def audit() -> None:
    pending = [('paddleocr', '')]
    seen = set()
    while pending:
        name, extra = pending.pop()
        if (name, extra) in seen:
            continue
        seen.add((name, extra))
        try:
            dist = metadata.distribution(name)
        except metadata.PackageNotFoundError:
            print('missing:', name)
            continue
        print(name, dist.version, extra or 'base')
        for raw in dist.requires or []:
            req = Requirement(raw)
            if req.marker and not req.marker.evaluate({'extra': extra}):
                continue
            key = canonicalize_name(req.name)
            if key != 'paddlex' and not key.startswith(('opencv-', 'paddlepaddle')):
                continue
            try:
                installed = metadata.version(key)
                status = 'compatible' if installed in req.specifier else 'version mismatch'
            except metadata.PackageNotFoundError:
                status = 'absent'
            print(' ', req, status)
            if key == 'paddlex':
                pending.extend((key, tag) for tag in ['', *sorted(req.extras)])
    providers = sorted(metadata.packages_distributions().get('cv2', []))
    print('cv2 providers:', providers, 'discoverable:', find_spec('cv2') is not None)
    if len(providers) > 1:
        print('warning: multiple installed distributions provide cv2')


if __name__ == '__main__':
    audit()