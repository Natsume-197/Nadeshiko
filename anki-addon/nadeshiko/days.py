"""
What the site needs to know of a deck: its cards of the next days in Anki's own order, their dates, and how it is set up.

It is worked out on a copy of the collection, in this same program: Anki keeps the file for itself. The reader's own is
only read, so neither the deck they had chosen nor their undo change.
"""

from __future__ import annotations

import contextlib
import json
import shutil
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from anki.collection import Collection, Config
from anki.utils import ids2str

from .answers import ANSWERED, DAY, IN_STEPS, NEW

DAYS = 7
OF_PRESET = ('fsrsParams6', 'fsrsParams5', 'fsrsWeights', 'desiredRetention', 'easyDaysPercentages', 'autoplay')
OF_PARTS = {'new': ('delays', 'perDay', 'bury'), 'lapse': ('delays',), 'rev': ('maxIvl', 'perDay', 'bury')}
"""What the site looks at."""


def cards_of(col: Collection, deck: int) -> str:
    """For SQL: those of the deck and the ones below it, also while they are away in a filtered deck."""
    decks = ids2str(col.decks.deck_and_child_ids(deck))
    return f'(did in {decks} or odid in {decks})'


class Copy:
    """Of the collection, in a folder that has nothing else and goes away afterwards, with the one it is in."""

    def __init__(self, folder: Path) -> None:
        self._folder, self._path = folder, folder / 'collection.anki2'
        self._media = ''
        self.made = 0.0
        """Nothing that is in it from after this moment is the reader's."""

    def make(self, col: Collection) -> None:
        """Inside an operation of Anki's. Some small things are written outside of them, and then the copy is no good."""
        self._media = col.media.dir()
        for _ in range(5):
            written = col.db.scalar('select total_changes()')
            self.delete()
            self._folder.mkdir(parents=True)
            shutil.copyfile(col.path, self._path)
            if (last := Path(f'{col.path}-wal')).exists():  # what SQLite has not put in its place yet
                shutil.copyfile(last, f'{self._path}-wal')
            if col.db.scalar('select total_changes()') == written:
                self.made = time.time()
                return
        raise RuntimeError('the collection does not stop changing')

    def delete(self) -> None:
        shutil.rmtree(self._folder, ignore_errors=True)
        with contextlib.suppress(OSError):  # another opening has its own in there
            self._folder.parent.rmdir()

    def open(self) -> Collection:
        col = Collection(str(self._path))
        col.db.execute('pragma synchronous = off')  # it will be thrown away
        # The pictures of its formulas are where the reader has them. If one is missing, this is not the place to make it.
        col.media._dir = self._media
        col.set_config_bool(Config.Bool.RENDER_LATEX, False)
        return col


def snapshot(copy: Copy, deck: int) -> tuple[dict[str, Any], dict[int, list[Any]]]:
    """
    All that the site needs to review the deck but how the cards look, and the row of each of its cards, whenever it
    comes. The copy is left some days ahead.
    """
    lists: list[list[int]] = []
    for day in range(DAYS):
        # Anki looks at the date when it opens.
        col = copy.open()
        try:
            if day:
                col.sched.unbury_deck(deck)  # as it does by itself when the day changes with the program open
            else:
                said, rows, ends = _today(col, deck), _rows(col, deck), datetime.fromtimestamp(col.sched.day_cutoff)
                setup = {each: _setup(col, each) for each in {deck, *(row[1] for row in rows.values())}}
            lists.append(_queue(col, deck))
            if day < DAYS - 1:
                col.db.transact(lambda: _all_good(col, deck, lists[-1]))
                col.db.transact(lambda: _tomorrow(col))
        finally:
            col.close()
    listed = [rows[card] for card in dict.fromkeys(card for cards in lists for card in cards)]
    said |= {
        # By the calendar: a day with a change of clocks is longer or shorter.
        'days': [{'ends': round((ends + timedelta(days=n)).timestamp() * 1000), 'cards': cards} for n, cards in enumerate(lists)],
        'decks': [setup[each] for each in sorted({deck, *(row[1] for row in listed)})],
        'cards': listed,
    }
    return said, rows


def _today(col: Collection, deck: int) -> dict[str, Any]:
    # Of the last thousand answers, how many were each button.
    buttons = dict(
        col.db.all(
            f'''select ease, count() from (select ease from revlog where ease between 1 and 4
                and cid in (select id from cards where {cards_of(col, deck)}) order by id desc limit 1000) group by ease'''
        )
    )
    return {
        'name': col.decks.name(deck),
        'ankiId': deck,
        'utcOffset': round(datetime.now().astimezone().utcoffset().total_seconds() / 60),
        'dayStartHour': col.get_config('rollover', 4),
        'today': col.sched.today,
        'newCardsIgnoreReviewLimit': bool(col.get_config('newCardsIgnoreReviewLimit', False)),
        'loadBalancerEnabled': bool(col.get_config('loadBalancerEnabled', True)),
        'ratings': [buttons.get(ease, 0) for ease in (1, 2, 3, 4)],
    }


def _setup(col: Collection, deck: int) -> dict[str, Any]:
    preset, own = col.decks.config_dict_for_deck_id(deck), col.decks.get(deck)
    read = {name: preset[name] for name in OF_PRESET if name in preset}
    read |= {part: {name: preset[part][name] for name in names if name in preset[part]} for part, names in OF_PARTS.items()}
    return {
        'id': deck,
        'preset': read,
        'retention': own.get('desiredRetention'),
        'reviewLimit': own.get('reviewLimit'),
        'newLimit': own.get('newLimit'),
    }


def _rows(col: Collection, deck: int) -> dict[int, list[Any]]:
    """Each card as Anki has it, with what older versions do not keep in it: when it was answered last, and its memory."""
    rows, inside = {}, cards_of(col, deck)
    last: dict[int, int] | None = None
    for *row, data in col.db.execute(
        f'select id, iif(odid, odid, did), type, queue, iif(odue, odue, due), ivl, left, reps, lapses, data from cards where {inside}'
    ):
        card, kind = row[0], row[2]
        kept = json.loads(data or '{}')
        answered, memory = kept.get('lrt'), (kept.get('s'), kept.get('d'))
        if kind != NEW and not answered:
            if last is None:
                theirs = f'{ANSWERED} and cid in (select id from cards where {inside})'
                last = dict(col.db.all(f'select cid, max(id) / 1000 from revlog where {theirs} group by cid'))
            answered = last.get(card)
        if kind != NEW and not memory[0]:
            found = col.compute_memory_state(card)
            memory = (found.stability, found.difficulty)
        rows[card] = [*row, answered, *memory]
    return rows


def _queue(col: Collection, deck: int) -> list[int]:
    """What there is for the day, in the order of the reviewer. The steps whose minutes are not up go at the end."""
    col.decks.set_current(deck)
    ready = [each.card.id for each in col.sched.get_queued_cards(fetch_limit=100_000).cards]
    # Not one left in a filtered deck that another device has deleted: Anki does not show it any more, and can't answer it.
    shown = f'queue = {IN_STEPS} and did in (select id from decks)'
    steps = col.db.list(f'select id from cards where {shown} and {cards_of(col, deck)} order by due')
    return list(dict.fromkeys([*ready, *steps]))


def _all_good(col: Collection, deck: int, cards: list[int]) -> None:
    """Each day of the lists supposes that the ones before were done."""
    # With a queue in memory Anki only takes its first card. Choosing another deck drops it.
    col.decks.set_current(1)
    col.decks.set_current(deck)
    for card_id in cards:
        for _ in range(9):
            card = col.get_card(card_id)
            card.start_timer()
            states = col._backend.get_scheduling_states(card_id)
            col.sched.answer_card(col.sched.build_answer(card=card, states=states, rating=2))
            if col.get_card(card_id).queue != IN_STEPS:
                break


def _tomorrow(col: Collection) -> None:
    """All that is stored becomes a day older. FSRS counts from `lrt`: without it the order would not be Anki's."""
    col.db.execute('update col set crt = crt - ?', DAY)
    col.db.execute('update cards set due = due - ? where queue = 1 or (type in (1, 3) and due > 1000000000)', DAY)
    col.db.execute(
        "update cards set data = json_set(data, '$.lrt', json_extract(data, '$.lrt') - ?) where data like '%\"lrt\"%'", DAY
    )
