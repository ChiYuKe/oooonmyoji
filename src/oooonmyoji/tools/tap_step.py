"""Dispatch exactly one visual recorder tap to an explicitly selected device."""

import argparse
import sys
from pathlib import Path

from ..config import load_config
from autoflow.devices.coordinates import CoordinateMapper
from autoflow.devices.factory import connect_at_task_boundary
from autoflow.runtime.instances import expand_runtime_instances


def tap_step(config_path: Path, instance_id: str, x: int, y: int) -> None:
    if not isinstance(instance_id, str) or not instance_id or instance_id.strip() != instance_id:
        raise ValueError('请选择有效的模拟器实例')
    if type(x) is not int or type(y) is not int or not (0 <= x < 1920 and 0 <= y < 1080):
        raise ValueError('点击位置超出参考画面')
    config = expand_runtime_instances(load_config(config_path, devices_only=True))
    # Do not synthesize a missing MuMu instance or fall back to the first device.
    try:
        instance = config.instance(instance_id)
    except StopIteration as error:
        raise ValueError('所选实例已离线，请刷新实例列表') from error
    device, _ = connect_at_task_boundary(config, instance)
    try:
        mapper = CoordinateMapper(1920, 1080, device.width, device.height)
        device.tap(*mapper.point(x, y))
    finally:
        device.close()


def main() -> int:
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument('--config', required=True, type=Path)
    parser.add_argument('--instance', required=True)
    parser.add_argument('--x', required=True, type=int)
    parser.add_argument('--y', required=True, type=int)
    args = parser.parse_args()
    try:
        tap_step(args.config, args.instance, args.x, args.y)
    except Exception as error:
        print(f'录制点击失败：{error}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
