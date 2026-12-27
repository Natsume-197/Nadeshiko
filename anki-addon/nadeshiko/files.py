"""
The pictures, sounds and fonts of the cards: which ones the media folder has, and sending them.
"""

from __future__ import annotations

import html
import json
import re
import stat
import sys
import unicodedata
import urllib.parse
from collections import deque
from collections.abc import Callable, Iterable
from pathlib import Path

from .client import Client

Mark = tuple[str, int, int]
"""Name, size, and when it changed."""

PIECE = 2_000_000
"""Bytes of a request: one of 10 MB would take minutes on a slow line, and be lost whole if it is cut."""
LARGEST = 10_000_000
MOST = 1000
SLOWEST_LINE = 20_000
"""Bytes in a second."""

QUOTED = r"""(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))"""
LINKED = [
    *(re.compile(rf'{name}\s*=\s*{QUOTED}') for name in ('src', 'href', 'data', 'poster')),
    re.compile(r"""url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s"')]+))"""),
]
"""One for each: beginning with a letter that is always the same, they are four times as fast."""
OF_TEMPLATE = re.compile(r'_(?<![\w.%-]_)[\w.-]+\.\w{2,5}\b')
"""The files of a template have an underscore before their name. A script or another file can name them in any way."""
WITH_NAMES = ('.css', '.js', '.mjs', '.html', '.json')


class Media:
    """What the cards name and the folder has, looked at once for each name."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self._seen: dict[str, Mark | None] = {}
        self._inside: dict[str, list[str]] = {}

    def named(self, *texts: str) -> list[str]:
        """What a page with that inside may ask for. Some are not files, or not here."""
        found: dict[str, None] = {}
        for text in texts:
            text = text.replace('SRC', 'src')  # as some old editors wrote it
            for pattern in LINKED:
                found |= dict.fromkeys(_file(next(filter(None, match), '')) for match in pattern.findall(text))
            found |= dict.fromkeys(OF_TEMPLATE.findall(text))
        return [sys.intern(name) for name in found if name]

    def here(self, names: Iterable[str]) -> list[str]:
        """Those that the folder has, and those that the scripts and styles of a template bring by themselves."""
        here: dict[str, None] = {}
        look = deque(names)
        while look:
            name = look.popleft()
            if name not in here and self.mark(name):
                here[name] = None
                look.extend(self._brings(name))
        return [*here]

    def mark(self, name: str) -> Mark | None:
        if name not in self._seen:
            self._seen[name] = self._look(name)
        return self._seen[name]

    def read(self, name: str) -> bytes:
        return (self.folder / name).read_bytes()

    def _look(self, name: str) -> Mark | None:
        if not name or len(name) > 255 or re.search(r'[/\\\x00-\x1f]', name):
            return None
        try:
            there = (self.folder / name).stat()
        except OSError:
            return None
        if not stat.S_ISREG(there.st_mode) or not there.st_size:
            return None
        return unicodedata.normalize('NFC', name), there.st_size, int(there.st_mtime)  # the form that the site has them in

    def _brings(self, name: str) -> list[str]:
        if not (name.startswith('_') and name.lower().endswith(WITH_NAMES)):
            return []
        if name not in self._inside:
            text = self.read(name).decode(errors='ignore')
            self._inside[name] = self.named(text) if name.lower().endswith('.css') else [*dict.fromkeys(OF_TEMPLATE.findall(text))]
        return self._inside[name]


def _file(address: str) -> str:
    """The one that an address of the page asks for. With a scheme it is somewhere else."""
    path = re.split(r'[?#]', html.unescape(address).strip())[0]
    return '' if re.match(r'[a-z][a-z0-9+.-]*:', path, re.IGNORECASE) else urllib.parse.unquote(path)


def send_files(
    site: Client,
    deck: int,
    media: Media,
    names: Iterable[str],
    goes_on: Callable[[], bool],
    went: Callable[[int], None] = lambda count: None,
) -> list[str]:
    """In that order. The ones that are left when it can't go on."""
    left = deque(names)
    while left and goes_on():
        marks: list[Mark] = []
        contents: list[bytes] = []
        while left and len(marks) < MOST and (not marks or sum(map(len, contents)) + media.mark(left[0])[1] <= PIECE):
            try:
                content = media.read(left[0])
            except OSError:
                content = b''  # deleted since we looked
            name, _, changed = media.mark(left.popleft())
            if 0 < len(content) <= LARGEST:
                marks.append((name, len(content), changed))
                contents.append(content)
        if marks:
            body = b'\n'.join((json.dumps({'deck': deck, 'files': marks}).encode(), b''.join(contents)))
            site.insist('POST', '/v1/addon/deck/files', body, 30 + len(body) / SLOWEST_LINE)
            went(len(marks))
    return list(left)
