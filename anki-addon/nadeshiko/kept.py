"""
What the cards of a deck that the reader left only on the site had of their own here: their sentences, pictures and sounds.
The deck is there already. This sends its notes as they are, for the site to see what is in them, and then the files that
it asks for. Nothing of it changes Anki.

It can be cut anywhere and repeated: the site says each time what it does not have yet.
"""

from __future__ import annotations

import json
import re
import time
import unicodedata
from collections import Counter, defaultdict, deque
from collections.abc import Callable, Iterator, Mapping, Sequence
from functools import partial
from pathlib import Path
from typing import Any

from anki.collection import Collection
from anki.utils import ids2str
from aqt.qt import QBuffer, QByteArray, QColor, QImage, QImageReader, QIODevice, QPainter, Qt

from .cards import Query, field_names, pieces, word_in
from .client import SLOWEST_PIECE, Client
from .files import LARGEST, SLOWEST_LINE, Media
from .files import PIECE as PIECE_OF_FILES
from .jobs import Anki
from .store import Store

SITTING = 3 * 60
"""Seconds of one round, as in `own.py`."""
AGAIN = 60 * 60
"""Seconds until it looks again for what this Anki did not have."""
AT_ONCE = 200
"""Notes that are read together."""
PIECE = 1_000_000
"""Letters of a request with notes."""
SAMPLES, LONGEST_SAMPLE = 60, 2_000
LONGEST_FIELD = 10_000
"""Letters of each."""
MOST_FILES = 100
SOUND = re.compile(r'\[sound:([^\]\n]+)\]')

LARGE, LARGE_MOVING = 150_000, 3_000_000
LONGEST_SIDE, QUALITY = 1280, 80
"""The same as `smallPicture.ts` does with those of a file."""


class Kept:
    """For one opening of a profile."""

    def __init__(self, sent: Store) -> None:
        self._sent = sent
        self._idle: tuple[int, float] = (0, 0)
        """What was left when there was nothing of it here, and until when that holds."""

    def bring(self, anki: Anki, site: Client, count: int, words: Query | None) -> bool:
        """`count` is how much the site waits for. Whether there is more for the next round."""
        if count == self._idle[0] and time.monotonic() < self._idle[1]:
            return False
        until = time.monotonic() + SITTING
        goes_on = lambda: not anki.closed and time.monotonic() < until
        asked = site.ask('GET', '/v1/addon/kept', slowest=SLOWEST_PIECE)
        media = Media(Path(anki.read(lambda col: col.media.dir())))
        came = False
        for deck in asked['decks']:
            went = self._notes(anki, site, deck, words, media, goes_on)
            if went is None:
                return True
            came = came or went
        if came:
            asked = site.ask('GET', '/v1/addon/kept', slowest=SLOWEST_PIECE)
        if self._files(site, asked['files'], media, goes_on):
            return True
        self._idle = (count, time.monotonic() + AGAIN)
        return False

    def _notes(
        self, anki: Anki, site: Client, deck: Mapping[str, Any], words: Query | None, media: Media, goes_on: Callable[[], bool]
    ) -> bool | None:
        """Whether this Anki has the deck, or None when it is cut."""
        kinds = anki.read(partial(_by_kind, deck['cards']))
        if not kinds:
            return False
        for kind, cards in kinds.items():
            about = anki.read(partial(_about, kind, words or {'wordField': None, 'readingField': None}))
            for some in pieces(cards, AT_ONCE):
                for notes in _split(anki.read(partial(_read, some))):
                    if not goes_on():
                        return None
                    marks = map(media.mark, _named(media, notes))
                    files = [mark[:2] for mark in marks if mark]
                    site.insist('POST', '/v1/addon/kept/notes', {'deck': deck['id'], **about, 'notes': notes, 'files': files})
        here = {card for cards in kinds.values() for card in cards}
        site.insist('POST', '/v1/addon/kept/done', {'deck': deck['id'], 'gone': [card for card in deck['cards'] if card not in here]})
        self._sent.set(kept=[*{*self._sent.get('kept', []), deck['id']}])
        return True

    def _files(self, site: Client, files: Sequence[Sequence[Any]], media: Media, goes_on: Callable[[], bool]) -> bool:
        """Whether some are left."""
        brought, left = self._sent.get('kept', []), deque(files)
        while left:
            if not goes_on():
                return True
            marks: list[list[int]] = []
            contents: list[bytes] = []
            while left and len(marks) < MOST_FILES:
                card, file, name, _, deck = left[0]
                content = _content(media, name, file == 0)
                if marks and sum(map(len, contents)) + len(content) > PIECE_OF_FILES:
                    break
                left.popleft()
                # Without anything in it, the site waits for it no more. Of a deck of another computer, that one says it.
                if content or deck in brought:
                    marks.append([card, file, len(content)])
                    contents.append(content)
            if marks:
                body = b'\n'.join((json.dumps({'files': marks}).encode(), b''.join(contents)))
                if site.insist('POST', '/v1/addon/kept/files', body, 30 + len(body) / SLOWEST_LINE)['full']:
                    return False
        return False


def _by_kind(wanted: Sequence[int], col: Collection) -> dict[int, list[int]]:
    """The cards of these that are here, by their note type."""
    kinds: dict[int, list[int]] = defaultdict(list)
    for card, kind in col.db.execute(
        f'select c.id, n.mid from cards c join notes n on n.id = c.nid where c.id in {ids2str(wanted)} order by c.id'
    ):
        kinds[kind].append(card)
    return dict(kinds)


def _about(kind: int, query: Query, col: Collection) -> dict[str, Any]:
    """A note type: its fields, which one has the word, and some notes. They are always the same ones, whatever is left to send."""
    names, notes = field_names(col)[kind], col.db.list('select id from notes where mid = ? order by id', kind)
    some = notes[:: max(1, len(notes) // SAMPLES)][:SAMPLES]
    samples = col.db.list(f'select flds from notes where id in {ids2str(some)} order by id')
    field = Counter(word_in(names, fields, query).field for fields in samples).most_common(1)[0][0]
    return {'fields': names, 'word': names.index(field) if field in names else 0, 'samples': [_fields(each, LONGEST_SAMPLE) for each in samples]}


def _read(cards: Sequence[int], col: Collection) -> list[dict[str, Any]]:
    rows = col.db.all(
        f'select c.id, n.guid, n.flds from cards c join notes n on n.id = c.nid where c.id in {ids2str(cards)} order by c.id'
    )
    return [{'card': card, 'guid': guid, 'fields': _fields(fields)} for card, guid, fields in rows]


def _fields(fields: str, longest: int = LONGEST_FIELD) -> list[str]:
    return [field[:longest] for field in fields.split('\x1f')]


def _split(notes: Sequence[dict[str, Any]]) -> Iterator[list[dict[str, Any]]]:
    piece, size = [], 0
    for note in notes:
        length = sum(map(len, note['fields']))
        if piece and size + length > PIECE:
            yield piece
            piece, size = [], 0
        piece.append(note)
        size += length
    if piece:
        yield piece


def _named(media: Media, notes: Sequence[Mapping[str, Any]]) -> list[str]:
    """The files that these name, each once."""
    texts = [field for note in notes for field in note['fields']]
    sounds = [name for text in texts for name in SOUND.findall(text)]
    # Its name is written as it is, or as HTML has it.
    return [*dict.fromkeys([*media.named(*texts), *sounds, *(name.replace('&amp;', '&') for name in sounds)])]


def _content(media: Media, name: str, is_picture: bool) -> bytes:
    """Nothing when it is not here, or when it is more than the site takes."""
    for written in (unicodedata.normalize(form, name) for form in ('NFC', 'NFD')):
        try:
            content = media.read(written) if media.mark(written) else b''
        except OSError:
            continue  # deleted since we looked
        if not content:
            continue
        content = smaller(content) if is_picture else content
        return content if len(content) <= LARGEST else b''
    return b''


def smaller(content: bytes) -> bytes:
    """A picture as large as a card has use for."""
    if len(content) <= (LARGE_MOVING if _moves(content) else LARGE):
        return content
    data = QByteArray(content)
    source = QBuffer(data)
    source.open(QIODevice.OpenModeFlag.ReadOnly)
    reader = QImageReader(source)
    reader.setAutoTransform(True)  # a phone writes how it was held
    image = reader.read()
    if image.isNull():
        return content
    if max(image.width(), image.height()) > LONGEST_SIDE:
        image = image.scaled(
            LONGEST_SIDE, LONGEST_SIDE, Qt.AspectRatioMode.KeepAspectRatio, Qt.TransformationMode.SmoothTransformation
        )
    small = _written(image, 'WEBP') or _written(_on_white(image), 'JPEG')
    return small if small and len(small) < len(content) else content


def _moves(content: bytes) -> bool:
    """What moves would stay still."""
    start = content[:1000]
    if start.startswith(b'GIF8') or start[4:12] == b'ftypavis':
        return True
    if start[8:16] == b'WEBPVP8X':
        return bool(start[20] & 2)
    return start[1:4] == b'PNG' and b'acTL' in start


def _written(image: QImage, kind: str) -> bytes:
    """Nothing when this Qt does not write that kind."""
    written = QBuffer()
    written.open(QIODevice.OpenModeFlag.WriteOnly)
    return bytes(written.data()) if image.save(written, kind, QUALITY) else b''


def _on_white(image: QImage) -> QImage:
    """Nothing shows through a JPEG."""
    whole = QImage(image.size(), QImage.Format.Format_RGB32)
    whole.fill(QColor('white'))
    painter = QPainter(whole)
    painter.drawImage(0, 0, image)
    painter.end()
    return whole
