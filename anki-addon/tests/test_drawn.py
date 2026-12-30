"""
Whether this Anki draws the same as the one that wrote `drawn.jsonl`. A deck that somebody brings to the site in a file is drawn
there by code of ours, and `frontend/app/utils/ankiTemplate.test.ts` holds it to that file. If a new Anki draws something else,
write it again with that one, and that test says what has to change on the site.

    DRAWN=write python -m unittest test_drawn            writes it again, with this Anki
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
FILE = HERE / 'drawn.jsonl'


@unittest.skipIf(int_version() < 261_100, 'an older one draws some things in another way, and the site goes by the new ones')
class Drawn(unittest.TestCase):
    maxDiff = 2_000

    def test_anki_goes_on_drawing_the_same(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            said = Path(folder) / 'said'
            subprocess.run([sys.executable, HERE / 'drawn.py', said], check=True, timeout=120)
            text = said.read_text(encoding='utf-8')
        if os.environ.get('DRAWN') == 'write':
            FILE.write_text(text, encoding='utf-8')
        for ours, theirs in zip(FILE.read_text(encoding='utf-8').splitlines(), text.splitlines(), strict=True):
            self.assertEqual(json.loads(ours), json.loads(theirs))
