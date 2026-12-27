"""
What each sync of answers did to the reader's cards, so that it can be taken back whole, in any order, weeks later.

One file for each, in a folder of the profile: which answers and how their cards were, on the disk before Anki is touched,
and afterwards how it left them.
"""

from __future__ import annotations

import time
from collections.abc import Iterable, Sequence
from dataclasses import asdict
from pathlib import Path
from typing import Any

from anki.collection import Collection, OpChanges
from anki.utils import ids2str

from .answers import ANSWERED, BY_HAND, NEW, SUSPENDED, Answer, at_home, queue_of, row_of, set_memory, write
from .store import Store
from .texts import Told

FOLDER = 'nadeshiko-journal'
KEPT = 50
BURIED = -2
STATE = ('did', 'type', 'queue', 'due', 'ivl', 'factor', 'reps', 'lapses', 'left')
State = dict[str, Any]
"""A card, out of any filtered deck: those columns, its `data`, and the `memory` that Anki works out from its history."""


class Sync:
    """One file. Its cards are under their number as text, as JSON has them."""

    def __init__(self, path: Path) -> None:
        self._store = Store(path)
        self.number = int(path.stem)
        self.today: int = self._store.get('today', -1)
        self.answers = [Answer(**each) for each in self._store.get('answers', [])]
        self.before: dict[str, State] = self._store.get('before', {})
        self.after: dict[str, State | None] = self._store.get('after', {})
        """Empty if Anki went off in the middle."""
        self.around: dict[str, Any] = self._store.get('around', {})
        self.there = True
        """For the window: `is_there` when it looked."""

    def keep(self) -> None:
        answers = [asdict(answer) for answer in self.answers]
        self._store.set(today=self.today, answers=answers, before=self.before, after=self.after, around=self.around)

    def delete(self) -> None:
        self._store.delete()

    def is_there(self, col: Collection) -> bool:
        """It is not once the reader has taken it back, undone it, or opened a backup from before."""
        return bool(col.db.scalar(f'select 1 from revlog where id in {self._rows()} limit 1'))

    def is_elsewhere(self, col: Collection) -> bool:
        """AnkiWeb has it, and numbers what it has."""
        return bool(col.db.scalar(f'select 1 from revlog where id in {self._rows()} and usn != -1 limit 1'))

    def _rows(self) -> str:
        return ids2str(answer.row for answer in self.answers)


class Journal:
    """Only inside an operation of Anki's, which are one at a time."""

    def __init__(self, folder: Path) -> None:
        self._folder = folder
        self.changes = 0
        """How many times it has changed, for whoever shows it."""

    def syncs(self) -> list[Sync]:
        """The last one first."""
        return [Sync(path) for path in self._files()]


    def write(self, col: Collection, answers: Sequence[Answer], label: str) -> OpChanges:
        """`answers.write`, and what it takes to undo it."""
        self._folder.mkdir(exist_ok=True)
        earlier = self._files()
        # In order even if the clock of the computer goes back.
        number = max([time.time_ns() // 1_000_000, *(int(path.stem) + 1 for path in earlier[:1])])
        cards = {answer.card for answer in answers}
        around = _Around(col, cards)
        sync = Sync(self._folder / f'{number}.json')
        sync.today, sync.answers, sync.before = col.sched.today, list(answers), _states(col, cards)
        sync.keep()
        try:
            changes = write(col, answers, label)
        except Exception:
            sync.delete()
            raise
        sync.after, sync.around = _states(col, cards), around.changes()
        sync.keep()
        for old in earlier[KEPT - 1 :]:
            Sync(old).delete()
        self.changes += 1
        return changes

    def settle(self, col: Collection) -> dict[str, int]:
        """
        If Anki went off while it wrote: a sync is there whole or not at all, and the history says which. Gives the row of
        each answer written from here. The reader may have taken them back since, and they do not come again.
        """
        rows: dict[str, int] = {}
        for sync in self.syncs():
            if sync.after:
                rows |= {answer.id: answer.row for answer in sync.answers}
                continue
            for answer in sync.answers:
                answer.row = row_of(col, answer) or 0
            if not sync.answers or not all(answer.row for answer in sync.answers):
                sync.delete()
                continue
            sync.after = _states(col, {answer.card for answer in sync.answers})
            for card in sync.after:
                if _answered_since(col, card, sync):
                    sync.after[card] = None
            sync.keep()
            rows |= {answer.id: answer.row for answer in sync.answers}
        return rows

    def take_back(self, col: Collection, sync: Sync) -> OpChanges:
        """
        The cards that nobody has answered since go back to what they were. The others keep the date they have now, and
        their memory is worked out without these answers.
        """
        later = [each for each in self.syncs() if each.number > sync.number and each.after]
        elsewhere, same_day = sync.is_elsewhere(col), sync.today == col.sched.today

        def everything() -> None:
            for card, left in sync.after.items():
                ours = [answer.row for answer in sync.answers if answer.card == int(card)]
                now, since = _state(col, card), _answered_since(col, card, sync)
                lapses = col.db.scalar(f'select count() from revlog where id in {ids2str(ours)} and ease = 1 and type in (1, 3)')
                col.db.execute(f'delete from revlog where id in {ids2str(ours)}')
                if not now:
                    continue

                def without(state: State, answered: bool) -> State:
                    """What the card would be if these answers had not come."""
                    old = dict(sync.before[card])
                    if old['queue'] < SUSPENDED and not same_day:
                        old['queue'] = queue_of(old['type'], old['due'])
                    if state == left:
                        return old
                    if not answered:
                        # In the deck and on the shelf where the reader has it now.
                        if left and state['did'] != left['did']:
                            old['did'] = state['did']
                        if left and state['queue'] < 0 <= left['queue']:
                            old['queue'] = state['queue']
                        return old
                    if state['type'] == NEW:
                        return state
                    return state | {'reps': state['reps'] - len(ours), 'lapses': state['lapses'] - lapses}

                _put(col, card, without(now, since))
                for other in later:
                    if card in other.before:
                        other.before[card] = without(other.before[card], _answered_since(col, card, sync, other))
                        if other.after[card] == now:
                            other.after[card] = _state(col, card)
            _give_back(col, sync.around, same_day)
            if elsewhere:
                # AnkiWeb has no way to hear that a row is gone: the reader chooses which side stays, whole.
                col.mod_schema(check=False)
            # All this leaves steps of undo that would do harm one by one. Any statement that is not a select clears them.
            col.db.execute('pragma user_version')

        col.db.transact(everything)
        for other in later:
            other.keep()
        self.changes += 1
        return OpChanges(card=True, note=True, deck=True, tag=True, browser_table=True, browser_sidebar=True, study_queues=True, mtime=True)

    def _files(self) -> list[Path]:
        return sorted(self._folder.glob('*.json'), reverse=True)


def back_up(col: Collection, folder: str) -> None:
    """Anki's own, among the others. It makes none if nothing has changed since the last one."""
    try:
        col.create_backup(backup_folder=folder, force=True, wait_for_completion=True)
    except Exception as error:
        raise Told('no_backup') from error


class _Around:
    """What the answers of today change besides their cards: the limits of the decks, and the notes."""

    def __init__(self, col: Collection, cards: Iterable[int]) -> None:
        self._col, self._cards = col, ids2str(cards)
        homes = col.db.list(f'select distinct iif(odid, odid, did) from cards where id in {self._cards}')
        self._decks = {each for home in homes for each in (home, *(parent['id'] for parent in col.decks.parents(home)))}
        self._before = self._look()

    def changes(self) -> dict[str, Any]:
        (spent, aside, leeches), now = self._before, self._look()
        return {
            'spent': {deck: [a - b for a, b in zip(now[0][deck], spent[deck])] for deck in spent},
            'aside': sorted(now[1] - aside),
            'leeches': sorted(now[2] - leeches),
        }

    def _look(self) -> tuple[dict[int, list[int]], set[int], set[int]]:
        col, spent = self._col, {}
        for deck in self._decks:
            common = col._backend.get_deck(deck).common
            today = common.last_day_studied == col.sched.today
            spent[deck] = [common.new_studied, common.review_studied, common.milliseconds_studied] if today else [0, 0, 0]
        notes = f'(select nid from cards where id in {self._cards})'
        aside = col.db.list(f'select id from cards where nid in {notes} and queue = {BURIED} and id not in {self._cards}')
        return spent, set(aside), set(col.db.list(f"select id from notes where id in {notes} and tags like '% leech %'"))


def _give_back(col: Collection, around: dict[str, Any], same_day: bool) -> None:
    if leeches := col.db.list(f"select id from notes where id in {ids2str(around.get('leeches', []))}"):
        col.tags.bulk_remove(leeches, 'leech')
    if not same_day:
        return  # a new day has already given back the rest
    for deck_id, (new, reviews, ms) in around.get('spent', {}).items():
        if col.db.scalar('select 1 from decks where id = ?', int(deck_id)):
            deck = col._backend.get_deck(int(deck_id))
            deck.common.new_studied -= new
            deck.common.review_studied -= reviews
            deck.common.milliseconds_studied -= ms
            col._backend.update_deck(deck)
    if aside := col.db.list(f"select id from cards where queue = {BURIED} and id in {ids2str(around.get('aside', []))}"):
        col.sched.unbury_cards(aside)


def _states(col: Collection, cards: Iterable[int]) -> dict[str, Any]:
    return {str(card): _state(col, card) for card in cards}


def _state(col: Collection, card_id: int | str) -> State | None:
    data = col.db.scalar('select data from cards where id = ?', int(card_id))
    if data is None:
        return None
    card = at_home(col.get_card(int(card_id)))
    return {name: getattr(card, name) for name in STATE} | {'data': data, 'memory': _memory(col, card_id)}


def _memory(col: Collection, card_id: int | str) -> float:
    return col.compute_memory_state(int(card_id)).stability or 0


def _put(col: Collection, card_id: str, state: State) -> None:
    """If Anki does not work out now the memory that it did then, with this history or these parameters, that of now is good."""
    values = {name: value for name, value in state.items() if name != 'memory'}
    values |= {'odid': 0, 'odue': 0, 'mod': int(time.time()), 'usn': -1}
    col.db.execute(f"update cards set {', '.join(f'{name} = ?' for name in values)} where id = ?", *values.values(), int(card_id))
    if state['type'] != NEW and state['memory'] != _memory(col, card_id):
        card = col.get_card(int(card_id))
        set_memory(col, card)
        col.update_card(card)


def _answered_since(col: Collection, card: str, sync: Sync, until: Sync | None = None) -> bool:
    """Whether the reader, or another sync, has done something with it after the answers of this one."""
    last = max(answer.row for answer in sync.answers if answer.card == int(card))
    theirs = ids2str(answer.row for answer in (until.answers if until else ()))
    return bool(
        col.db.scalar(
            f'select 1 from revlog where cid = ? and id > ? and id < ? and id not in {theirs} and ({ANSWERED} or type = {BY_HAND})',
            *(int(card), last, until.number if until else 1 << 62),
        )
    )
