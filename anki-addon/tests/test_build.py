from __future__ import annotations

import shutil
import tempfile
import unittest
import zipfile
from pathlib import Path

import support
import build


class Building(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.source, self.out = Path(folder.name) / 'nadeshiko', Path(folder.name) / 'out'
        shutil.copytree(build.SOURCE, self.source, ignore=shutil.ignore_patterns('__pycache__'))

    def test_only_what_is_ours_goes_in(self) -> None:
        for name in ('meta.json', '.env', 'notes.txt'):
            (self.source / name).write_text('secret')
        (self.source / 'user_files').mkdir()
        with zipfile.ZipFile(build.build(self.out, self.source)) as package:
            self.assertEqual(sorted(package.namelist()), sorted(build.PACKED))

    def test_a_module_that_nobody_named_stops_it(self) -> None:
        (self.source / 'new.py').write_text('')
        with self.assertRaises(SystemExit):
            build.build(self.out, self.source)

    def test_so_does_python_that_an_older_anki_cannot_read(self) -> None:
        with (self.source / 'texts.py').open('a') as file:
            file.write('\ntype Text = str\n')
        with self.assertRaises(SyntaxError):
            build.build(self.out, self.source)
