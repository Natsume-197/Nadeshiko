"""
What the reader has answered in Anki: every day, for the words they also study on the site, and once, if they ask for it
there, the whole history of a deck.

The site gets the whole history of each card that changed, and takes the answers it does not have. So one that was missed,
or that came late from a phone, goes with the next.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterator, Mapping
from typing import Any

from aqt.qt import QTimeZone

from .cards import Note, Query, day_zero, pieces, setup, studied, with_history
from .client import Client
from .jobs import Anki
from .store import Store

CARDS = 500
"""In one request, and `LARGEST` characters."""
LARGEST = 1_000_000
MOST = 50_000


def send_reviews(
    anki: Anki, site: Client, sent: Store, queries: list[Query], imported: str | None, look: Callable[[str], Mapping[int, Note]]
) -> None:
    """`imported`: the last history of Anki that the reader brought in. Until then the site had no cards for those words."""
    if sent.get('imported') != imported:
        history = sent.get('history') or {}
        was_ours = imported and history.get('import') == imported
        sent.set(imported=imported, reviews=history['marks'] if was_ours else {}, history=None)
    marks, taken = {_name(query): sent.get('reviews', {}).get(_name(query), {}) for query in queries}, set()
    try:
        for query in queries:
            notes = {note: seen for note, seen in look(query['decksQuery']).items() if note not in taken}
            taken |= notes.keys()
            old = marks[_name(query)] = {note: mark for note, mark in marks[_name(query)].items() if int(note) in notes}
            changed = [note for note, seen in notes.items() if old.get(str(note)) != seen.mark]
            for some in pieces(changed, CARDS):
                cards = [card for note in some for card in notes[note].cards]
                zero, found = anki.read(lambda col: (day_zero(col), with_history(col, studied(col, query, cards))))
                for part in _fitting([card for card in found if card['log']]):
                    site.insist('POST', '/v1/addon/reviews', {'day0': zero, 'cards': part})
                old |= {str(note): notes[note].mark for note in some}
    finally:
        # Whatever happens, what did arrive does not go again.
        if marks != sent.get('reviews'):
            sent.set(reviews=marks)


def send_history(
    anki: Anki, site: Client, sent: Store, query: Query, notes: Mapping[int, Note], told: Callable[[float], None]
) -> None:
    """The site keeps it apart until the reader looks at it there and says yes. `told` hears how much has gone, from 0 to 1."""
    cards = []
    for some in pieces(notes, 2000):
        cards += anki.read(lambda col: studied(col, query, (card for note in some for card in notes[note].cards)))
    if len(cards) > MOST:
        answers = dict(anki.read(lambda col: col.db.all('select cid, count() from revlog group by cid')))
        cards = sorted(cards, key=lambda card: -answers.get(card['id'], 0))[:MOST]
    ids = [card['id'] for card in cards]
    zero, deck = anki.read(lambda col: (day_zero(col), setup(col, ids) if ids else {}))
    zone = bytes(QTimeZone.systemTimeZoneId().data()).decode()
    started = site.ask('POST', '/v1/addon/imports', {'cards': len(cards), 'timeZone': zone, **deck})
    path, done = f'/v1/addon/imports/{started["import"]["id"]}', 0
    for some in pieces(cards, CARDS):
        for part in _fitting(anki.read(lambda col: with_history(col, some))):
            site.insist('POST', f'{path}/cards', {'from': done, 'day0': zero, 'cards': part})
            done += len(part)
            told(done / len(cards))
    site.insist('POST', f'{path}/check', {})
    marks = {_name(query): {str(note): seen.mark for note, seen in notes.items()}}
    sent.set(history={'import': started['import']['id'], 'marks': marks})


def _name(query: Query) -> str:
    return json.dumps([query['decksQuery'], query['wordField'], query['readingField']], ensure_ascii=False)


def _fitting(cards: list[dict[str, Any]]) -> Iterator[list[dict[str, Any]]]:
    """In lists that each fit in one request."""
    part, size = [], 0
    for card in cards:
        length = len(json.dumps(card, ensure_ascii=False))
        if part and size + length > LARGEST:
            yield part
            part, size = [], 0
        part.append(card)
        size += length
    if part:
        yield part
