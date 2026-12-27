"""
What the add-on keeps for one Anki profile, in three files of its own in the profile's folder: ACCOUNT has the key and the
scenes changed, SENT, which can be large, what the site already has, and PROGRESS what is shown under the decks.

The folder follows the profile when it is renamed, and goes to the trash with it. AnkiWeb and Anki's backups only take
the collection and its media, and an update of the add-on only replaces the add-on. Nobody deletes them with the add-on:
see `leave.py`.
"""

from __future__ import annotations

import json
import os
import threading
from pathlib import Path
from typing import Any

from aqt import mw

ACCOUNT = 'nadeshiko.json'
SENT = 'nadeshiko-sent.json'
PROGRESS = 'nadeshiko-progress.json'


class Store:
    """One for each opening of a profile, shared by everything that works for it: two would undo each other's changes."""

    def __init__(self, path: Path) -> None:
        self._path, self._part = path, path.with_suffix('.part')
        self._deleted = False
        self._lock = threading.Lock()
        self._values = self._read()

    def get(self, name: str, default: Any = None) -> Any:
        return self._values.get(name, default)

    def set(self, **values: Any) -> None:
        """Kept at once, whole or not at all, also if the computer goes off. None forgets a value."""
        with self._lock:
            self._write(self._values | values)

    def start_over(self, **values: Any) -> None:
        with self._lock:
            self._write(values)

    def add(self, name: str, value: Any, most: int) -> None:
        """To the end of a list, which keeps its last ones."""
        with self._lock:
            self._write(self._values | {name: [*self._values.get(name, []), value][-most:]})

    def delete(self) -> None:
        """The file, for good: whatever is still working here writes nothing more."""
        with self._lock:
            self._deleted, self._values = True, {}
            for path in (self._path, self._part):  # the second, if the computer went off while it was written
                path.unlink(missing_ok=True)

    def _read(self) -> dict[str, Any]:
        """A file that cannot be read is one of somebody who has not connected yet."""
        try:
            read = json.loads(self._path.read_text(encoding='utf8'))
        except (OSError, ValueError):
            return {}
        return read if isinstance(read, dict) else {}

    def _write(self, values: dict[str, Any]) -> None:
        if self._deleted:
            return
        values = {name: value for name, value in values.items() if value is not None}
        self._part.unlink(missing_ok=True)
        with os.fdopen(os.open(self._part, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w', encoding='utf8') as file:
            file.write(json.dumps(values, ensure_ascii=False))  # several times faster than `dump`
            file.flush()
            os.fsync(file.fileno())
        os.replace(self._part, self._path)
        self._values = values


def of_profile(name: str) -> Store:
    """That of the profile that is open now."""
    return Store(Path(mw.pm.profileFolder()) / name)


def of_everybody(*names: str) -> list[Store]:
    """Those of every profile of this computer, open or not."""
    return [Store(path) for name in names for path in Path(mw.pm.base).glob(f'*/{name}')]
