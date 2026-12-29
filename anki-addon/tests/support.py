"""What the tests share: a collection of Anki's own, and stand-ins for its window and for the site."""

from __future__ import annotations

import sys
import tempfile
import time
import unittest
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from anki.collection import Collection  # Anki's modules only load after this one
from anki.cards import Card
from anki.lang import set_lang
from anki.notes import Note
from nadeshiko.answers import Answer, answer_of
from nadeshiko.client import SiteError
from nadeshiko.store import Store

DAY = 86_400
set_lang('en_US')


class Room:
    """`jobs.Anki` without a window: what is asked is done at once."""

    reviewing = closed = False

    def __init__(self, col: Collection) -> None:
        self.col = col

    def read(self, op: Callable[[Collection], Any]) -> Any:
        return op(self.col)

    change = read


class Site:
    """`client.Client` without a network: it keeps what it is asked, and answers what `answers` says for each route."""

    def __init__(self, **answers: Any) -> None:
        self.answers, self.asked = answers, []

    def ask(self, method: str, path: str, body: Any = None, slowest: float = 0) -> Any:
        self.asked.append((method, path, body))
        name = path.removeprefix('/v1/addon/').split('/')[0]
        answer = self.answers.get(name)
        answer = answer(method, path, body) if callable(answer) else answer
        if isinstance(answer, Exception):
            raise answer
        return answer

    insist = ask

    def bodies(self, path: str) -> list[Any]:
        return [body for _, asked, body in self.asked if asked == f'/v1/addon/{path}']


class Case(unittest.TestCase):
    """A new collection for each test, with the deck Mining and a note type like those of the readers."""

    FIELDS = ('Expression', 'ExpressionReading', 'Sentence', 'Picture')

    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.col = Collection(str(self.folder / 'collection.anki2'))
        self.addCleanup(lambda: self.col.db and self.col.close())
        self.deck = self.col.decks.id('Mining')
        self.kind('Mine', self.FIELDS, ['{{Expression}}'])
        self.room, self.sent = Room(self.col), Store(self.folder / 'sent.json')

    def kind(self, name: str, fields: tuple[str, ...], fronts: list[str], cloze: bool = False) -> None:
        kinds = self.col.models
        kind = kinds.new(name)
        kind['type'] = int(cloze)
        for field in fields:
            kinds.add_field(kind, kinds.new_field(field))
        for number, front in enumerate(fronts):
            card = kinds.new_template(f'Card {number + 1}')
            card['qfmt'], card['afmt'] = front, front
            kinds.add_template(kind, card)
        kinds.add_dict(kind)

    def add(self, *values: str, kind: str = 'Mine', deck: int | None = None) -> Note:
        note = self.col.new_note(self.col.models.by_name(kind))
        note.fields = [*values, *[''] * (len(note.fields) - len(values))]
        self.col.add_note(note, deck or self.deck)
        return note

    def study(self, note: Note, days: int = 5, card: int = 0, **changes: Any) -> Card:
        """As if it had been answered: a row in its history, and the card in review for those days."""
        card = note.cards()[card]
        self.answered = getattr(self, 'answered', 1_760_000_000_000) + DAY * 1000
        self.col.db.execute(
            'insert into revlog values (?, ?, -1, 3, ?, 0, 2500, 4000, 0)', self.answered, card.id, days
        )
        card.type, card.queue, card.due, card.ivl, card.reps = 2, 2, self.col.sched.today + days, days, card.reps + 1
        for name, value in changes.items():
            setattr(card, name, value)
        self.col.update_card(card)
        return card

    def touch(self, table: str, number: int, seconds: int = 1) -> None:
        """Anki counts in seconds, and a test does not wait for the next one."""
        self.col.db.execute(f'update {table} set mod = mod + ? where id = ?', seconds, number)


class DeckCase(Case):
    """The deck with FSRS, in a collection of a hundred days whose day ends in half a day, whatever the time is."""

    def setUp(self) -> None:
        super().setUp()
        self.col.set_config('rollover', (datetime.now().hour + 12) % 24)
        self.col.set_config('fsrs', True)
        self.col.db.execute('update col set crt = crt - ?', 100 * DAY)
        self.col.close()
        self.col.reopen()
        self.col.sched.deck_due_tree()  # the first look at a new day brings back what was put aside until then

    def preset(self, part: str, **changes: Any) -> None:
        preset = self.col.decks.config_dict_for_deck_id(self.deck)
        preset[part].update(changes)
        self.col.decks.update_config(preset)

    def answer(self, card: Card, days: float, rating: int = 3, interval: int = 10, minutes: int = 0) -> Answer:
        """Given on the site that many days ago. Below zero, `interval` is a step."""
        self.given = getattr(self, 'given', 0) + 1
        at = round((time.time() - days * DAY + minutes * 60) * 1000)
        return answer_of({'id': f'id{self.given}', 'card': card.id, 'at': at, 'rating': rating, 'interval': interval, 'steps': interval < 0, 'ms': 4000})

    def press(self, card: Card, rating: int = 3) -> None:
        """A button in Anki, now."""
        states = self.col._backend.get_scheduling_states(card.id)
        card = self.col.get_card(card.id)
        card.start_timer()
        self.col.sched.answer_card(self.col.sched.build_answer(card=card, states=states, rating=rating - 1))

    def state(self, card: Card) -> list[Any]:
        return self.col.db.first('select did, type, queue, due, ivl, reps, lapses, left, odid, odue, factor, data from cards where id = ?', card.id)

    def everything(self) -> list[Any]:
        """All that an answer can change, but for the time of each change."""
        cards = self.col.db.all('select id, did, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, data from cards')
        return [cards, self.col.db.all('select * from revlog'), self.col.db.all('select id, tags from notes'), self.today()]

    def today(self) -> list[int]:
        """New cards and reviews that count for the limits of today."""
        deck = self.col.decks.get(self.deck)
        return [deck[name][1] if deck[name][0] == self.col.sched.today else 0 for name in ('newToday', 'revToday')]


OFFLINE = SiteError(0, 'no network')
