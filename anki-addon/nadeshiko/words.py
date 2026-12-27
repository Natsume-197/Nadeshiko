"""
The words the reader has in Anki, for their vocabulary on the site: the same ones and in the same form as when the site
reads them through AnkiConnect.
"""

from __future__ import annotations

import math
import time
from collections.abc import Mapping

from .cards import Note, Query, pieces, words
from .client import Client, SiteError
from .jobs import Anki
from .store import Store
from .texts import Told

PIECE = 2000
MOST = 100_000
DAY = 24 * 3600


def send_words(anki: Anki, site: Client, sent: Store, query: Query, notes: Mapping[int, Note]) -> None:
    """
    The notes that changed since the last time. All of them, in place of what the site had, the first time, when the reader
    chooses other decks, once a week, and a day after some were deleted.
    """
    if not notes:
        # A deck that was renamed is not a reader who forgot every word.
        raise Told('no_cards')
    if len(notes) > MOST:
        raise Told('too_many')
    before = sent.get('words') or {}
    old = before['marks'] if before.get('query') == query else {}
    marks = {str(note): seen.mark for note, seen in notes.items()}
    age = time.time() - before.get('at', 0)
    # Not only after a week: a clock that was once in the future would put it off until then.
    everything = not old or not 0 <= age <= 7 * DAY or (age > DAY and not old.keys() <= marks.keys())
    chosen = [note for note in notes if everything or old.get(str(note)) != marks[str(note)]]
    items = []
    for some in pieces(chosen, PIECE):
        items += anki.read(lambda col: words(col, query, (card for note in some for card in notes[note].cards)))
    if items:
        _upload(site, items, everything)
        sent.set(words={
            'query': dict(query),
            'at': int(time.time()) if everything else before['at'],
            'marks': marks if everything else old | marks,
        })


def _upload(site: Client, items: list[dict], everything: bool) -> None:
    """The site takes the pieces, and works on them once it has them all."""
    parts, upload = math.ceil(len(items) / PIECE), {'totalItems': len(items)}
    for n, some in enumerate(pieces(items, PIECE)):
        piece = {'items': some, 'chunkIndex': n, 'chunkTotal': parts, 'replace': everything}
        status = site.insist('POST', '/v1/addon/words', upload | piece)
        upload = {'importId': status['importId']}
    for pause in (1, 1, 2, *[3] * 200):
        if status['status'] not in ('reading', 'processing'):
            break
        time.sleep(pause)
        status = site.ask('GET', f'/v1/addon/words/{upload["importId"]}')
    if status['status'] != 'applied':
        raise SiteError(500, f'the words ended {status["status"]}')
