"""高速 Android 模拟器自动化程序包。"""

from contextlib import contextmanager
from typing import Iterator


def _select_desktop_sdk() -> str | None:
    from pathlib import Path

    root = Path(__file__).resolve().parents[2]
    packaged = (root / "app" / "package.json").is_file()
    if not packaged:
        # Downloaded embedded runtimes see the checkout root but not src/.
        from importlib.util import find_spec

        if find_spec("autoflow") is not None:
            return None
        root = root.parent / "autoflow-device-sdk"
    else:
        from importlib.metadata import distributions

        packages = [d for d in distributions(path=[str(root)]) if d.name == "autoflow-device-sdk"]
        if len(packages) != 1:
            raise ImportError("Missing or ambiguous desktop AutoFlow package")
        if packages[0].version != "0.1.0":
            raise ImportError(f"Unexpected desktop AutoFlow version: {packages[0].version}")

    from importlib import import_module
    import sys

    expected = root / "autoflow" / "__init__.py"
    if not expected.is_file() or expected.resolve() != expected:
        raise ImportError("Missing or ambiguous desktop AutoFlow package")
    # Keep the normal dependency order; only resolve the SDK from the release root.
    from importlib.machinery import ModuleSpec, PathFinder

    class DesktopFinder:
        @staticmethod
        def find_spec(fullname: str, path: object = None, target: object = None) -> ModuleSpec | None:
            if fullname == "autoflow":
                return PathFinder.find_spec(fullname, [str(root)])
            return None

    finder = DesktopFinder()
    sys.meta_path.insert(0, finder)
    try:
        sdk = import_module("autoflow")
        if not sdk.__file__ or Path(sdk.__file__).resolve() != expected:
            raise ImportError("Conflicting AutoFlow already loaded in desktop process")
    finally:
        sys.meta_path.remove(finder)
    return None if packaged else str(root)


_CHECKOUT_SDK = _select_desktop_sdk()


@contextmanager
def _worker_sdk_path() -> Iterator[None]:
    """Make the checkout fallback visible to spawned workers for this run only."""
    import sys

    # spawn copies sys.path, not the temporary DesktopFinder or sys.modules.
    # Leave installed SDKs and packaged desktops on their normal import paths.
    entry = _CHECKOUT_SDK
    if entry is None or entry in sys.path:
        yield
        return
    sys.path.append(entry)
    try:
        yield
    finally:
        sys.path.remove(entry)
