"""
The whole deck, for the reader's lists and figures on the site: the word of each card and where it stands, and what was
done on each day. The cards of the next days, the ones that are reviewed there, go before: see `deck.py`.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping, Sequence
from typing import Any

from anki.collection import Collection

from .answers import ANSWERED, HOUR, SUSPENDED
from .cards import Query, field_names, numbered, pieces, word_in
from .client import Client
from .days import cards_of
from .jobs import Anki, Closed

PIECE = 1000
KNOWN = 21
"""Days between reviews from which a word is known, as on the site."""


def _cards(col: Collection, deck: int) -> str:
    """For SQL. A note with several cards is one word, and `main` the one that says where it stands: the first that comes up."""
    return f'(select id, nid, row_number() over (partition by nid order by queue = {SUSPENDED}, id) = 1 as main from cards where {cards_of(col, deck)})'


def words_of(col: Collection, deck: int, rows: Mapping[int, Sequence[Any]], query: Query) -> list[dict[str, Any]]:
    """`rows` is what `days.py` read of each card."""
    names, found = field_names(col), []
    for card, note, main, kind, guid, fields in col.db.execute(
        f'select c.id, c.nid, c.main, n.mid, n.guid, n.flds from {_cards(col, deck)} c join notes n on n.id = c.nid order by c.id'
    ):
        word = word_in(names[kind], fields, query)
        number, reading = numbered(guid, fields)
        found.append({
            'row': rows[card],
            'note': note,
            'main': bool(main),
            'word': word.text,
            'reading': reading or word.reading,
            'wordId': number,
        })
    return found


def history(col: Collection, deck: int, until: float) -> list[list[Any]]:
    """
    Of each study day, counted from 1970: how many answers, words and milliseconds; how many words were met; of the cards
    that came back before they were known, how many and how many of those were remembered, and the same of the known ones;
    how many words more are known since; and then what `_answers` adds. `until`, because in a copy there are answers that
    nobody gave.
    """
    told, shift = f'r.id <= {int(until * 1000)}', HOUR * col.get_config('rollover', 4)
    day = f"cast(strftime('%s', r.id / 1000 - {shift}, 'unixepoch', 'localtime') as integer) / 86400"
    days = col.db.all(
        f'''with mine as materialized {_cards(col, deck)}, met as materialized (
          select min(r.id) from mine c join revlog r on r.cid = c.id where {ANSWERED} and {told} group by c.nid
        ), answer as (
          select r.id, r.ease, r.time, r.type, r.lastIvl >= {KNOWN} as known, c.nid, c.main, {ANSWERED} as given, {day} as day,
                 (r.ivl >= {KNOWN}) - lag(r.ivl >= {KNOWN}, 1, 0) over card as more,
                 max(iif({ANSWERED}, {day}, null)) over (card rows between unbounded preceding and 1 preceding) as last
          from mine c join revlog r on r.cid = c.id where {told} window card as (partition by r.cid order by r.id)
        ), first as (
          -- A second answer of the day says nothing of the memory.
          select *, given and type = 1 and last is not day as back from answer
        ) select day, sum(given), count(distinct iif(given, nid, null)), sum(iif(given, time, 0)), sum(type = 0 and id in met),
                 sum(back and not known), sum(back and not known and ease > 1), sum(back and known), sum(back and known and ease > 1),
                 sum(iif(main, more, 0))
          from first group by day having sum(given) or sum(main and more) order by day'''
    )
    answers = _answers(col, deck, told, day)
    return [[*done, *answers.get(done[0], NO_ANSWERS)] for done in days]


KINDS = 4
"""Of cards, as the figures of Anki have them: learning, relearning, young and mature."""
NO_ANSWERS: tuple[list, list, list] = ([0] * 4 * KINDS, [0] * KINDS, [])


def _answers(col: Collection, deck: int, told: str, day: str) -> dict[int, tuple[list, list, list]]:
    """
    Of each day with answers: how many were each of the four buttons, one kind of card after another; the milliseconds of
    each kind; and the hours of the clock with some, how many and how many of them right. One from a filtered deck counts as
    what the card was.
    """
    kind = f'case when r.type = 2 then 1 when r.type = 0 or (r.type = 3 and r.lastIvl <= 0) then 0 else 2 + (r.lastIvl >= {KNOWN}) end'
    hour = "cast(strftime('%H', r.id / 1000, 'unixepoch', 'localtime') as integer)"
    found: dict[int, tuple[list, list, dict[int, list[int]]]] = {}
    for at, clock, which, ease, count, ms in col.db.execute(
        f'''select {day}, {hour}, {kind}, min(ease, 4), count(), sum(time) from revlog r
            where cid in (select id from cards where {cards_of(col, deck)}) and {ANSWERED} and {told} group by 1, 2, 3, 4 order by 1, 2'''
    ):
        buttons, times, hours = found.setdefault(at, ([0] * 4 * KINDS, [0] * KINDS, {}))
        buttons[4 * which + ease - 1] += count
        times[which] += ms
        there = hours.setdefault(clock, [0, 0])
        there[0] += count
        there[1] += count if ease > 1 else 0
    return {at: (buttons, times, [[clock, *there] for clock, there in hours.items()]) for at, (buttons, times, hours) in found.items()}


def send_listing(anki: Anki, site: Client, about: Mapping[str, Any], cards: Sequence[Mapping[str, Any]], days: Sequence, sent: Sequence[str]) -> list[str]:
    """
    Each piece is all that there is between two numbers of card, so one that is missing from it has left the deck. The ones
    that went the same the last time do not go: `sent` is what this gave back then.
    """
    marks, after = [], None
    parts = [*pieces(cards, PIECE)] or [[]]
    for n, some in enumerate(parts):
        until = some[-1]['row'][0] if n < len(parts) - 1 else None
        piece = {'after': after, 'until': until, 'cards': some, 'history': days if until is None else None}
        marks.append(hashlib.sha1(json.dumps(piece).encode()).hexdigest())
        if marks[n : n + 1] != [*sent[n : n + 1]]:
            if anki.closed:
                raise Closed
            site.insist('PUT', '/v1/addon/deck/list', {**about, **piece})
        after = until
    return marks
