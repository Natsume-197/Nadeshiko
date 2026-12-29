"""
Whether this Anki gives the same days as the one that wrote `intervals.jsonl`. The site has to give them too to the cards of
their decks, and `backend/tests/services/anki/deck/intervals.test.ts` holds it to that file. If a new Anki gives others,
write it again with that one, and that test says what has to change on the site.

    INTERVALS=write python -m unittest test_intervals            writes it again, with this Anki
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from anki.utils import int_version

HERE = Path(__file__).resolve().parent
FILE = HERE / 'intervals.jsonl'


@unittest.skipUnless(sys.platform == 'linux', 'only there can Anki be given another date')
@unittest.skipIf(int_version() < 261_100, 'an older one gives other days, and the site goes by the new ones')
class Intervals(unittest.TestCase):
    maxDiff = 2_000

    def test_anki_goes_on_giving_the_same_days(self) -> None:
        with tempfile.TemporaryDirectory() as name:
            folder = Path(name)
            subprocess.run(['cc', '-O2', '-shared', '-fPIC', '-o', folder / 'clock.so', HERE / 'clock.c', '-ldl'], check=True)
            (folder / 'clock').write_bytes(bytes(8))
            date = {'LD_PRELOAD': f'{folder / "clock.so"}', 'MONTHS_CLOCK': f'{folder / "clock"}', 'TZ': 'UTC'}
            subprocess.run([sys.executable, HERE / 'intervals.py', folder / 'said'], env={**os.environ, **date}, check=True, timeout=300)
            said = (folder / 'said').read_text()
        if os.environ.get('INTERVALS') == 'write':
            FILE.write_text(said)
        for ours, theirs in zip(FILE.read_text().splitlines(), said.splitlines(), strict=True):
            ours, theirs = json.loads(ours), json.loads(theirs)
            for before, now in zip(ours['answers'], theirs['answers']):
                self.assertEqual(before, now)
            self.assertEqual(ours, theirs)
