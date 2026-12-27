"""
What the reader knows of their anime, for the panel under their decks (`underdecks.py`): the last answer of the site, the
covers, and which titles they have pinned. All of it is kept, so that it is there as soon as Anki opens and without network.

Nothing here reads or changes a card.
"""

from __future__ import annotations

import base64
import contextlib
import time
import urllib.parse
from collections.abc import Callable, Mapping, Sequence
from typing import Any, NamedTuple

from aqt.qt import QBuffer, QIODevice, QImage, QRect, Qt

from .client import Client, SiteError
from .store import Store

DAY = 86_400
COVER = (120, 176)
"""Twice as large as it is shown, for the screens that have more points."""
MOST_PINS = 20
"""What the site answers about."""


class Day(NamedTuple):
    ends: int
    grew: int
    """How many more words they knew when it ended. It can be fewer."""


def last_days(history: Sequence[Sequence[int]], known: int, cutoff: int, now: float, most: int = 7) -> list[Day]:
    """
    The days of this Anki, the oldest first and today the last one. `history` has how many words they knew since each moment,
    and `cutoff` is when one of its days ends. There are fewer than `most` when it is not known what they knew before.
    """
    ends = cutoff + -((cutoff - int(now)) // DAY) * DAY
    points = sorted((at, count) for at, count in history)
    if not points:
        return []
    days, before = [], None
    for end in range(ends - most * DAY, ends + 1, DAY):
        then = known if end == ends else next((count for at, count in reversed(points) if at < end), None)
        if then is None:
            continue
        if before is None and end != ends - most * DAY:
            before = points[0][1]  # they began that day
        if before is not None:
            days.append(Day(end, then - before))
        before = then
    return days


def shrink(picture: bytes) -> str | None:
    """A cover as it goes in the page, or None if it is not a picture."""
    image = QImage.fromData(picture)
    if image.isNull():
        return None
    wide, high = COVER
    modes = Qt.AspectRatioMode.KeepAspectRatioByExpanding, Qt.TransformationMode.SmoothTransformation
    image = image.scaled(wide, high, *modes)
    image = image.copy(QRect((image.width() - wide) // 2, (image.height() - high) // 2, wide, high))
    buffer = QBuffer()
    buffer.open(QIODevice.OpenModeFlag.WriteOnly)
    image.convertToFormat(QImage.Format.Format_RGB32).save(buffer, 'JPG', 85)
    return base64.b64encode(bytes(buffer.data())).decode()


class Progress:
    """That of one profile. `ask` is for a thread that can wait for the network."""

    def __init__(self, store: Store, tell: Callable[[], None]) -> None:
        """`tell()` is called, from any thread, when there is something else to show."""
        self.store, self._tell = store, tell
        self._question: str | None = None

    @property
    def answer(self) -> Mapping[str, Any] | None:
        return self.store.get('answer')

    @property
    def pins(self) -> list[Mapping[str, str]]:
        """Each with its `id` and its `title`."""
        return self.store.get('pins', [])

    def pin(self, pins: list[Mapping[str, str]]) -> None:
        self.store.set(pins=[{'id': each['id'], 'title': each['title']} for each in pins][:MOST_PINS])

    def cover(self, title: Mapping[str, Any]) -> str | None:
        return self.store.get('covers', {}).get(title['cover'])

    def days(self) -> list[Day]:
        return last_days(self.answer['history'], self.answer['known'], self.store.get('cutoff', 0), time.time())

    def forget(self) -> None:
        """Nothing of this is in another account. What was on its way is not kept either."""
        self._question = None
        self.store.start_over()
        self._tell()

    def ask(self, site: Client, fetch: Callable[[str], bytes], which: str, cutoff: int | None = None) -> bool:
        """Says whether something is still being counted. `cutoff`: when the day of this Anki ends."""
        query = {} if which == 'auto' else {'from': which}
        if which == 'pinned':
            query['titles'] = ','.join(each['id'] for each in self.pins)
        question = self._question = urllib.parse.urlencode(query)
        answer = site.ask('GET', '/v1/addon/progress' + (f'?{question}' if question else ''))
        # They may have chosen something else while it came.
        if not answer or self._question != question:
            return False
        self._keep(answer=answer, cutoff=cutoff or self.store.get('cutoff'))
        self._bring_covers(answer['titles'], fetch, question)
        return bool(answer['pending'])

    def _bring_covers(self, titles: Sequence[Mapping[str, Any]], fetch: Callable[[str], bytes], question: str) -> None:
        had = self.store.get('covers', {})
        covers = {title['cover']: had[title['cover']] for title in titles if title['cover'] in had}
        for url in (title['cover'] for title in titles if title['cover'] not in had):
            with contextlib.suppress(SiteError):  # the next time
                if cover := shrink(fetch(url)):
                    covers[url] = cover
        if self._question == question:
            self._keep(covers=covers)

    def _keep(self, **values: Any) -> None:
        before = {name: self.store.get(name) for name in values}
        if values != before:
            self.store.set(**values)
            self._tell()
