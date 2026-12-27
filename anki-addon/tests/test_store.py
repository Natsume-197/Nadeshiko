from __future__ import annotations

import stat
import sys
import tempfile
import threading
import unittest
from pathlib import Path

import support
from nadeshiko.store import Store


class Keeping(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / 'nadeshiko.json'

    def test_what_is_kept_is_there_the_next_time(self) -> None:
        store = Store(self.path)
        store.set(key='nade_1', account='猫')
        store.set(account=None)
        for number in range(5):
            store.add('scenes', number, 3)
        store = Store(self.path)
        self.assertEqual([store.get(name) for name in ('key', 'account', 'scenes')], ['nade_1', None, [2, 3, 4]])
        store.start_over(link='x')
        self.assertEqual((Store(self.path).get('key'), Store(self.path).get('link')), (None, 'x'))

    @unittest.skipIf(sys.platform == 'win32', 'Windows keeps the folder of each user to themselves')
    def test_nobody_else_on_the_computer_reads_it(self) -> None:
        Store(self.path).set(key='nade_1')
        self.assertEqual(stat.S_IMODE(self.path.stat().st_mode), 0o600)

    def test_a_file_that_makes_no_sense_is_an_empty_one(self) -> None:
        for text in ('', '{"key": ', '[1]', '\x00'):
            self.path.write_text(text)
            store = Store(self.path)
            self.assertIsNone(store.get('key'))
            store.set(key='nade_1')
            self.assertEqual(Store(self.path).get('key'), 'nade_1')

    def test_once_deleted_nothing_writes_it_again(self) -> None:
        store = Store(self.path)
        store.set(key='nade_1')
        # What a computer that went off in the middle leaves.
        self.path.with_suffix('.part').write_text('{"key": "nade_1"')
        store.delete()
        store.set(key='nade_2')
        self.assertEqual(list(self.path.parent.iterdir()), [])

    def test_two_at_once_lose_nothing(self) -> None:
        store = Store(self.path)
        many = [threading.Thread(target=lambda n=n: store.set(**{f'n{n}': n})) for n in range(20)]
        for each in many:
            each.start()
        for each in many:
            each.join()
        self.assertEqual([Store(self.path).get(f'n{n}') for n in range(20)], list(range(20)))
