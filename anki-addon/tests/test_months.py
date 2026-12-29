"""
Weeks of a reader who reviews on the site, on their computer and on their phone, against the same weeks in Anki alone: see
`months.py`. Each number is another reader, who always does the same.

    MONTHS=500-559 python -m unittest test_months            plays those, and not the four of always
"""

from __future__ import annotations

import contextlib
import json
import os
import signal
import subprocess
import sys
import tempfile
import unittest
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
DAYS = 40
ZONES = 'UTC', 'Europe/Madrid', 'America/New_York', 'Asia/Tokyo'
"""Where each reader lives. In two of them the clocks change."""
AT_LEAST = {
    'site': 200, 'computer': 50, 'phone': 100, 'by hand': 15, 'decks sent': 5, 'power cuts': 0.5, 'rounds on hold': 1, 'cards compared': 2000,
}
"""What has to happen to each reader, on average. Less would prove nothing."""


@unittest.skipUnless(sys.platform == 'linux', 'only there can Anki be given another date')
class Months(unittest.TestCase):
    def test_every_card_ends_as_in_anki_alone(self) -> None:
        first, last = map(int, os.environ.get('MONTHS', '1-4').split('-'))
        readers, done = range(first, last + 1), Counter()
        with tempfile.TemporaryDirectory() as folder:
            self.folder = Path(folder)
            subprocess.run(['cc', '-O2', '-shared', '-fPIC', '-o', self.folder / 'clock.so', HERE / 'clock.c', '-ldl'], check=True)
            with ThreadPoolExecutor(min(os.cpu_count() or 1, 4)) as pool:
                for reader, report in zip(readers, pool.map(self.play, readers)):
                    with self.subTest(f'MONTHS={reader}-{reader}'):
                        done.update(report['done'])
                        self.assertFalse(report['wrong'], json.dumps(report['wrong'][:5], ensure_ascii=False, indent=1))
        for what, least in AT_LEAST.items():
            self.assertGreaterEqual(done[what], int(least * len(readers)), what)

    def play(self, reader: int) -> dict[str, Any]:
        folder = self.folder / str(reader)
        folder.mkdir()
        (folder / 'clock').write_bytes(bytes(8))
        date = {'LD_PRELOAD': f'{self.folder / "clock.so"}', 'MONTHS_CLOCK': f'{folder / "clock"}', 'TZ': ZONES[reader % len(ZONES)]}
        command, streams = [sys.executable, HERE / 'months.py', str(reader), str(DAYS), folder], (subprocess.PIPE, subprocess.STDOUT)
        with subprocess.Popen(command, env={**os.environ, **date}, stdout=streams[0], stderr=streams[1], start_new_session=True) as run:
            try:
                said = run.communicate(timeout=600)[0].decode()
            except subprocess.TimeoutExpired:
                said = 'It does not end.'
            finally:
                with contextlib.suppress(ProcessLookupError):
                    os.killpg(run.pid, signal.SIGKILL)  # its AnkiWeb too
        report = folder / 'report.json'
        return json.loads(report.read_text()) if report.exists() else {'done': {}, 'wrong': [said[-3000:]]}
