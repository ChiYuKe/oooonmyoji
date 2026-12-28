import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from src.oooonmyoji.tools import soul_export as export


class ScanCooldownTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def test_boundary_and_instance_isolation(self):
        with patch.object(export.time, 'time', return_value=1000) as clock:
            export.reserve_scan(self.root, 'a')
            export.reserve_scan(self.root, 'b')
            clock.return_value = 1000 + 21599
            with self.assertRaisesRegex(ValueError, '下次可读取时间'):
                export.reserve_scan(self.root, 'a')
            clock.return_value += 1
            export.reserve_scan(self.root, 'a')

    def test_concurrent_reservations(self):
        def attempt(_):
            try:
                export.reserve_scan(self.root, 'a')
                return True
            except ValueError as error:
                self.assertIn('6 小时冷却', str(error))
                return False

        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(sum(pool.map(attempt, range(4))), 1)

    def test_storage_failure_blocks_scan(self):
        (self.root / 'artifacts').touch()
        with self.assertRaisesRegex(ValueError, '已停止读取'):
            export.reserve_scan(self.root, 'a')

    def test_cancelled_hero_export_blocks_soul_export(self):
        instance = SimpleNamespace(id='a', adb_serial='local', package='test')
        with (patch.object(export.sys, 'argv', ['test', '--config', 'cfg', '--instance', 'a', '--output', 'out']),
              patch.object(export.threading, 'Thread'), patch.object(export, 'emit') as emit,
              patch.object(export, 'load_config', return_value=SimpleNamespace(root_dir=self.root)),
              patch.object(export, 'discover_runtime_instances', return_value=[instance]),
              patch.object(export, 'resolve_adb_path'), patch.object(export, 'Adb'),
              patch.object(export, 'acquire') as souls):
            def cancel(*args):
                raise export.Cancelled()

            self.assertEqual(export.main(cancel, '式神仓库'), 0)
            self.assertEqual(emit.call_args.args[0]['type'], 'cancelled')
            self.assertEqual(export.main(souls), 1)
            self.assertIn('6 小时冷却', emit.call_args.args[0]['message'])
            souls.assert_not_called()
