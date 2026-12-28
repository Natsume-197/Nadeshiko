"""
Every answer that the reader has given to the cards of a deck, for what the site shows of each card and of the last days.
It goes in parts of thirty days, the newest first, and only the ones that the site does not have: the old ones never change.
"""

from __future__ import annotations

import hashlib
import json
from typing import Any

from anki.collection import Collection

from .answers import ANSWERED, BY_HAND, DAY
from .client import Client
from .days import cards_of
from .jobs import Anki, Closed

PART = 30 * DAY * 1000
MOST = 100_000
"""Answers in a part, which goes in one request."""


def _kept(col: Collection, deck: int, until: float) -> str:
    """For SQL. `until`, because in a copy there are answers that nobody gave."""
    mine = f'cid in (select id from cards where {cards_of(col, deck)})'
    return f'revlog where {mine} and ({ANSWERED} or type = {BY_HAND}) and id between 0 and {int(until * 1000)}'


def parts_of(col: Collection, deck: int, until: float) -> list[list[Any]]:
    """Each with a mark, which changes with anything that is in it, and how many answers it has."""
    read = f'id / {PART}, count(), sum(id % {PART}), sum(cid % {PART}), sum(ease), sum(ivl), sum(time)'
    return [
        [part, hashlib.sha1(json.dumps([part, *sums]).encode()).hexdigest(), min(sums[0], MOST)]
        for part, *sums in col.db.execute(f'select {read} from {_kept(col, deck, until)} group by 1 order by 1 desc')
    ]


def answers_of(col: Collection, deck: int, until: float, part: int) -> list[list[int]]:
    """The newest ones, if there are too many."""
    read = 'id, cid, ease, ivl, lastIvl, factor, time, type'
    rows = col.db.all(f'select {read} from {_kept(col, deck, until)} and id / {PART} = {part} order by id desc limit {MOST}')
    return rows[::-1]


def send_log(anki: Anki, site: Client, number: int, col: Collection, deck: int, until: float) -> None:
    """`number` is the one that the deck has on the site."""
    parts = parts_of(col, deck, until)
    missing = site.insist('POST', '/v1/addon/deck/log', {'deck': number, 'parts': parts})['parts']
    for part, mark, _ in parts:
        if part in missing:
            if anki.closed:
                raise Closed
            answers = answers_of(col, deck, until, part)
            site.insist('PUT', '/v1/addon/deck/log', {'deck': number, 'part': part, 'mark': mark, 'answers': answers})
