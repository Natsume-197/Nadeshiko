"""
The process that `test_months.py` starts: a reader who reviews one deck for weeks on Nadeshiko, on their computer and on
their phone. The network fails, Anki goes off halfway, and they change cards by hand too.

All of it is also done, each thing at its moment, in the twin: a collection that knows nothing of the site. Once everything
has arrived everywhere, each card has to be like its twin, with the same history. Anki answers, syncs and says what is
right. Only the site, the reader and the date (`clock.c`) are made up.

    months.py <seed> <days> <folder>            what it finds goes to <folder>/report.json
"""

from __future__ import annotations

import contextlib
import json
import mmap
import os
import random
import shutil
import socket
import struct
import subprocess
import sys
import time
import urllib.request
import uuid
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Iterator
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from unittest import mock

from support import Room
from anki.collection import AddNoteRequest, Collection
from anki.decks import UpdateDeckConfigs
from anki.errors import AnkiException
from nadeshiko import answers
from nadeshiko.client import SiteError
from nadeshiko.deck import Decks
from nadeshiko.journal import FOLDER, Journal, Sync
from nadeshiko.store import Store
from nadeshiko.waiting import Waiting

DECK, OTHER = 'Mining', 'Other'
"""The one that is reviewed on the site too, with those below it, and one that is not."""
DAYS, STRAIGHT, PAIRS = f'{DECK}::Days', f'{DECK}::Straight', f'{DECK}::Pairs'
OPTIONS: dict[str, dict[str, Any]] = {
    DECK: {},
    DAYS: {'learn_steps': [1, 1440, 4320], 'relearn_steps': [1440], 'leech_threshold': 4},
    STRAIGHT: {
        'learn_steps': [], 'relearn_steps': [], 'maximum_review_interval': 60, 'desired_retention': 0.85,
        'easy_days_percentages': [1, 1, 1, 1, 1, 0, 0.5],
    },
    PAIRS: {'learn_steps': [10, 480, 1440], 'bury_new': True, 'bury_reviews': True, 'bury_interday_learning': True},
}
NOTES = {DECK: 160, DAYS: 160, STRAIGHT: 160, PAIRS: 60, OTHER: 30}
CHANGES_OF_OPTIONS = (
    (DECK, {'desired_retention': 0.85}), (DECK, {'desired_retention': 0.92}),
    (DAYS, {'relearn_steps': []}), (DAYS, {'relearn_steps': [10]}), (DAYS, {'relearn_steps': [1440]}),
    (PAIRS, {'learn_steps': []}), (PAIRS, {'learn_steps': [1440]}), (PAIRS, {'learn_steps': [10, 480, 1440]}),
)
BY_HAND = 'suspend', 'unsuspend', 'bury', 'move', 'delete', 'forget', 'date', 'filter', 'preview', 'empty', 'edit', 'flag', 'options'
COMPARED = 'did', 'type', 'queue', 'due', 'ivl', 'reps', 'lapses', 'left', 'note', 'tags', 'pos', 's', 'd', 'dr', 'lrt'


LEARNT = 0
"""Type of the rows of the history from the first steps of a card."""


class PowerCut(BaseException):
    """Anki goes off. Nothing of the add-on can catch it."""


class Clock:
    """
    The date that this process and that of AnkiWeb live on. It goes on from where it is put, but what the program takes does
    not add up: a seed has to do the same on a slow computer.
    """

    def __init__(self) -> None:
        with open(os.environ['MONTHS_CLOCK'], 'r+b') as file:
            self._ahead = mmap.mmap(file.fileno(), 8)
        self._at = time.time()

    def put(self, when: float) -> None:
        self._at = when
        ahead = struct.unpack('q', self._ahead[:8])[0] + round((when - time.time()) * 1e9)
        self._ahead[:8] = struct.pack('q', ahead)

    def wait(self, seconds: float) -> None:
        self.put(max(self._at + seconds, time.time()))

    def pass_days(self, days: int = 1, hour: int = 10) -> None:
        day = datetime.fromtimestamp(self._at) + timedelta(days=days)
        self.put(day.replace(hour=hour, minute=0, second=0, microsecond=0).timestamp())


class Device:
    """One of the collections, in Anki."""

    def __init__(self, folder: Path) -> None:
        folder.mkdir()
        self.path, self.auth = folder / 'collection.anki2', None
        self.open()

    def open(self) -> None:
        self.col = Collection(str(self.path))
        self.col.db.execute('pragma synchronous = off')  # it would wait for the disk thousands of times

    def reopen(self) -> None:
        self.col.close()
        self.open()

    def start_from(self, other: Device) -> None:
        for each in (self, other):
            each.col.close()
        shutil.copyfile(other.path, self.path)
        for each in (self, other):
            each.open()


class Computer(Device):
    """One that has the add-on, which begins again each time that Anki opens."""

    def open(self) -> None:
        super().open()
        folder = self.path.parent
        sent = Store(folder / 'sent.json')
        self.waiting, self.deck = Waiting(sent, Journal(folder / FOLDER), str(folder)), Decks(sent, folder)


class AnkiWeb:
    """The server that Anki brings, with one reader."""

    def __init__(self, folder: Path) -> None:
        folder.mkdir()
        with socket.socket() as free:
            free.bind(('127.0.0.1', 0))
            port = free.getsockname()[1]
        self._url = f'http://127.0.0.1:{port}/'
        place = {'SYNC_USER1': 'reader:password', 'SYNC_HOST': '127.0.0.1', 'SYNC_PORT': f'{port}', 'SYNC_BASE': f'{folder}'}
        with open(folder / 'log.txt', 'wb') as log:
            self._process = subprocess.Popen([sys.executable, '-m', 'anki.syncserver'], env={**os.environ, **place}, stdout=log, stderr=log)
        for _ in range(200):
            with contextlib.suppress(OSError):
                urllib.request.urlopen(f'{self._url}health', timeout=2).close()
                return
            time.sleep(0.05)
        self.close()
        raise RuntimeError((folder / 'log.txt').read_text())

    def join(self, device: Device, upload: bool) -> None:
        col = device.col
        device.auth = col.sync_login('reader', 'password', self._url)
        col.close_for_full_sync()
        col.full_upload_or_download(auth=device.auth, server_usn=None, upload=upload)
        col.reopen(after_full_sync=True)
        device.reopen()

    def sync(self, device: Device) -> None:
        out = device.col.sync_collection(device.auth, False)
        if out.required != out.NO_CHANGES:
            raise AssertionError('Anki asks the reader which side to keep')

    def close(self) -> None:
        self._process.kill()
        self._process.wait()


class Site:
    """What the add-on asks of ours. `fails` is how often the network goes, for one request or for several."""

    def __init__(self, luck: random.Random, on_snapshot: Callable[[dict], None]) -> None:
        self._luck, self._on_snapshot, self.fails = luck, on_snapshot, 0.0
        self.on_hold = False
        """Its administrators have stopped what goes into Anki."""
        self._out = 0
        self._deck = {'id': 5, 'name': DECK, 'ankiId': None, 'status': 'asked', 'turnOnFsrs': True}
        self.answers: dict[str, dict[str, Any]] = {}
        """All that the reader has given."""
        self._claimed: dict[str, float] = {}
        self.done: dict[str, dict[str, Any]] = {}
        """Of those that it knows to be in Anki, what it was told."""
        self._drawn: set = set()
        self._routes = {
            'deck/answers/claim': self._claim, 'deck/answers/done': self._confirm, 'deck/plan': self._plan, 'deck/cards': self._cards,
            'deck/files': lambda body: None, 'deck/list': lambda body: None, 'deck/log': lambda body: {'parts': []}, 'deck': self._snapshot,
        }

    def state(self) -> dict[str, Any]:
        return {**self._deck, 'answers': len(self.answers) - len(self.done)}

    def give(self, **answer: Any) -> str:
        name = str(uuid.UUID(int=self._luck.getrandbits(128)))
        self.answers[name] = {'id': name, 'ms': 8000, **answer}
        return name

    def ask(self, method: str, path: str, body: Any = None, slowest: float = 0) -> Any:
        if not self._out and self._luck.random() < self.fails:
            self._out = self._luck.choice((1, 1, 5))
        lost, self._out = self._out > 0, max(self._out - 1, 0)
        if lost and self._luck.random() < 0.5:
            raise SiteError(self._luck.choice((0, 500, 503)), 'lost on its way')
        body = body if isinstance(body, bytes) else json.loads(json.dumps(body))
        told = json.loads(json.dumps(self._routes[path.removeprefix('/v1/addon/')](body)))
        if lost:
            raise SiteError(0, 'lost on its way back')
        return told

    def insist(self, *asked: Any) -> Any:
        for _ in range(2):
            with contextlib.suppress(SiteError):
                return self.ask(*asked)
        return self.ask(*asked)

    def _claim(self, body: dict) -> dict:
        if self.on_hold:
            return {'answers': [], 'wait': None}
        free = [name for name in self.answers if name not in self.done and self._claimed.get(name, 0) < time.time() - 600]
        given = sorted((self.answers[name] for name in free), key=lambda each: (each['at'], each['id']))[:500]
        self._claimed.update((each['id'], time.time()) for each in given)
        return {'answers': given, 'wait': None}

    def _confirm(self, body: dict) -> None:
        for each in body['results']:
            if self.done.setdefault(each['id'], each) != each:
                raise AssertionError(f'told twice, and not the same: {self.done[each["id"]]}, {each}')

    def _plan(self, body: dict) -> dict:
        lacks = lambda each: json.dumps(each) not in self._drawn
        return {'cards': [each[0] for each in body['cards'] if lacks(each)], 'styles': [each for each in body['styles'] if lacks(each)], 'files': []}

    def _cards(self, body: dict) -> None:
        self._drawn |= {json.dumps([each['id'], each['hash']]) for each in body['cards']} | {json.dumps(each['hash']) for each in body['styles']}

    def _snapshot(self, body: dict) -> None:
        if 'blocked' in body:
            raise AssertionError(f'the deck cannot be sent: {body["blocked"]}')
        self._deck.update(status='ready', ankiId=body['ankiId'], name=body['name'])
        self._on_snapshot(body)


def set_options(col: Collection, name: str, **changes: Any) -> None:
    """Saves the options of a deck, as their window does."""
    now = col.decks.get_deck_configs_for_update(col.decks.id(name))
    preset = next(each.config for each in now.all_config if each.config.id == now.current_deck.config_id)
    for option, value in changes.items():
        if isinstance(value, list):
            getattr(preset.config, option)[:] = value
        else:
            setattr(preset.config, option, value)
    request = UpdateDeckConfigs(target_deck_id=col.decks.id(name), configs=[preset], limits=now.current_deck.limits)
    for option in ('fsrs', 'apply_all_parent_limits', 'new_cards_ignore_review_limit', 'card_state_customizer'):
        setattr(request, option, getattr(now, option))
    col.decks.update_deck_configs(request)


def queue_of(col: Collection, name: str, most: int = 3000) -> list[int]:
    """The cards of today of that deck, in order."""
    col.decks.set_current(col.decks.id(name))
    cards = [each.card.id for each in col.sched.get_queued_cards(fetch_limit=most).cards]
    col.decks.set_current(1)  # with a queue in its memory, Anki lets nobody answer but the first one
    return cards


def press(col: Collection, number: int, rating: int) -> None:
    """A button of Anki."""
    states = col._backend.get_scheduling_states(number)
    card = col.get_card(number)
    card.start_timer()
    answer = col.sched.build_answer(card=card, states=states, rating=rating - 1)
    answer.milliseconds_taken = 8000
    col.sched.answer_card(answer)


def changed(col: Collection, since: int) -> set[int]:
    return {*col.db.list('select id from cards where mod >= ?', since)}


def look(col: Collection) -> dict[int, dict[str, Any]]:
    """Each card, as it is out of a filtered deck."""
    found = {}
    for number, did, odid, kind, queue, due, odue, ivl, reps, lapses, left, data, note, tags in col.db.execute(
        '''select c.id, did, odid, type, queue, due, odue, ivl, reps, lapses, left, c.data, n.flds, n.tags
           from cards c join notes n on n.id = c.nid'''
    ):
        due = (odue or due) if odid else due
        queue = answers.queue_of(kind, due) if queue >= 0 else max(queue, -2)
        # For Anki, no steps left and one left are the same.
        left, kept = max(left % 1000, 1) if kind in (answers.LEARNING, answers.RELEARNING) else 0, json.loads(data or '{}')
        found[number] = {
            'did': odid or did, 'type': kind, 'queue': queue, 'due': due, 'ivl': ivl, 'reps': reps, 'lapses': lapses, 'left': left,
            'note': note, 'tags': tags, **kept,
        }
    return found


def histories(col: Collection) -> dict[int, list[tuple[int, ...]]]:
    """Of each card: the second, the button, the interval and the kind of each row."""
    found = defaultdict(list)
    for at, card, *row in col.db.execute('select id / 1000, cid, ease, ivl, type from revlog order by id'):
        found[card].append((at, *row))
    return found


def has_beginning(rows: list[tuple[int, ...]]) -> bool:
    """Whether they say how the card was learnt, since it was last touched by hand. If not, Anki guesses its memory from the interval."""
    kinds = [kind for *_, kind in rows]
    since = kinds[len(kinds) - kinds[::-1].index(answers.BY_HAND) :] if answers.BY_HAND in kinds else kinds
    return since[:1] == [LEARNT]


def is_same(column: str, twin: Any, ours: Any) -> bool:
    if twin is None or ours is None:
        return twin == ours
    if column in ('s', 'd'):
        return abs(ours / twin - 1) < 0.0101
    if column == 'lrt':
        return abs(ours - twin) <= 2
    if column == 'due' and min(twin, ours) > 1_000_000_000:
        return abs(ours - twin) <= 303  # Anki delays a step by up to five minutes, by chance
    return twin == ours


def is_same_interval(twin: tuple[int, ...], ours: tuple[int, ...]) -> bool:
    (*_, told, kind), (*_, interval, as_what) = twin, ours
    if kind == answers.BY_HAND:
        return True
    if told < -answers.HOUR and interval == 1:
        return kind == as_what  # a step of hours, written so late that it ends tomorrow
    return told == interval and (kind == as_what or kind == 3)  # what was in a filtered deck there may be out of it here


class Months:
    def __init__(self, seed: int, days: int, folder: Path) -> None:
        self._luck, self._days, self._folder = random.Random(seed), days, folder
        self._clock, self._site = Clock(), Site(self._luck, self._see)
        self.done: Counter = Counter()
        self.wrong: list[dict[str, Any]] = []
        self._day = 0
        self._log = defaultdict(list)
        self._pending: dict[str, tuple[int, set[int]]] = {}
        """The answers of the site that Anki does not have: the card of each one, and all those that changed with it in the twin."""
        self._waiting: Counter = Counter()
        """In how many of those each card has changed."""
        self._given: list[int] = []
        """The cards answered on the site, in order."""
        self._last: Counter = Counter()
        self._heard = defaultdict(Counter)
        """The number of the last change of each card, and of the last one that each place has heard of."""
        self._apart: set[int] = set()
        """Cards changed in two places when one had not heard of the other: which of the two stays is up to Anki's sync."""
        self._late: set[int] = set()
        """Cards answered in Anki before an earlier answer of the site was there."""
        self._dated: set[int] = set()
        """Cards forgotten, or given a date, by hand."""
        self._excused: set[int] = set()
        """All that have ever been apart, or been given a date."""

    # --- The beginning ---

    def begin(self, web: AnkiWeb) -> None:
        self._web = web
        # In spring or in autumn, so that the clocks change in between where they do.
        self._clock.put(datetime(2026, self._luck.choice((2, 9)), 12, 10).timestamp())
        self._computer, self._twin = Computer(self._folder / 'computer'), Device(self._folder / 'twin')
        two = self._luck.random() < 0.4
        self.done['two computers'] += two
        self._phone = (Computer if two else Device)(self._folder / 'phone')  # for some readers it is another computer
        self._fill(self._computer.col)
        web.join(self._computer, upload=True)
        web.join(self._phone, upload=False)
        # The reader has just chosen the deck, and FSRS is off: the add-on turns it on.
        self._round(self._computer)
        web.sync(self._computer)
        web.sync(self._phone)
        self._twin.start_from(self._computer)

    def _fill(self, col: Collection) -> None:
        """Four weeks of reviews without FSRS, and cards that came in a file, with a date and without a history."""
        luck = self._luck
        for name, options in OPTIONS.items():
            if options:
                deck = col.decks.get(col.decks.id(name))
                deck['conf'] = col.decks.add_config_returning_id(name)
                col.decks.save(deck)
            set_options(col, name, new_per_day=10, reviews_per_day=200, **options)
        one, two = col.models.by_name('Basic'), col.models.by_name('Basic (and reversed card)')
        requests = []
        for n in range(max(NOTES.values())):
            for name in (name for name, most in NOTES.items() if n < most):
                note = col.new_note(two if name == PAIRS else one)
                note.fields = [f'{name} 語{n}', f'a meaning {n}']
                requests.append(AddNoteRequest(note=note, deck_id=col.decks.id(name)))
        col.add_notes(requests)
        # Anki takes from the number of a card the days that it adds to its intervals, and that number from the clock.
        for n, card in enumerate(col.db.list('select id from cards order by id')):
            col.db.execute('update cards set id = ? where id = ?', 1_700_000_000_000 + n, card)
        for _ in range(28):
            for name in (DECK, OTHER):
                for card in queue_of(col, name, 60):
                    press(col, card, luck.choices((1, 2, 3, 4), (12, 8, 70, 10))[0])
                    self._clock.wait(4)
            self._clock.pass_days()
            col.sched.deck_due_tree()
        new = col.db.list('select id from cards where type = 0 and did != ? order by id', col.decks.id(OTHER))
        for card in luck.sample(new, 60):
            col.db.execute(
                "update cards set type = 2, queue = 2, ivl = ?, factor = 2400, due = ?, reps = 6, data = '{}' where id = ?",
                luck.randrange(4, 50), col.sched.today + luck.randrange(12), card,
            )

    # --- The add-on ---

    def _round(self, computer: Computer) -> None:
        """What it does every five minutes."""
        self.done['rounds'] += 1
        self._see_today(computer)
        self._sending, room, site = computer, Room(computer.col), self._site
        rows = lambda: computer.col.db.scalar('select count() from revlog')
        before = rows()
        with contextlib.suppress(SiteError):
            computer.waiting.take(room, site, [site.state()], up_to_date=True, now=True, on_hold=site.on_hold)
        with contextlib.suppress(SiteError):
            computer.deck.of(5).send(room, site, site.state(), None, up_to_date=True, on_hold=site.on_hold)
        if site.on_hold:
            self.done['rounds on hold'] += 1
            if rows() != before:
                self._tell('answers that go in while the site is on hold', rows() - before)

    def _cut_round(self, computer: Computer) -> None:
        """Anki goes off in the middle of one. Often, with the answers in the history and before anybody has heard of it."""
        where, name = self._luck.choice(((Store, '_write'), (Site, 'ask'), (Sync, 'keep'), (answers._Writing, 'one')))
        step, left = getattr(where, name), self._luck.randrange(4)

        def until(*args: Any, **named: Any) -> Any:
            nonlocal left
            left -= 1
            if left < 0:
                raise PowerCut
            return step(*args, **named)

        try:
            with mock.patch.object(where, name, until):
                self._round(computer)
        except PowerCut:
            self.done['power cuts'] += 1
        computer.reopen()

    def _rounds(self, computer: Computer, leaves: float = 0.15) -> None:
        """Until nothing waits on the site, or the reader turns the computer off. The network is bad at first."""
        started, luck = int(time.time()), self._luck
        for n in range(30):
            self._site.fails = 0.25 if n < 12 else 0
            (self._cut_round if n < 12 and luck.random() < 0.2 else self._round)(computer)
            waits = self._site.state()['answers'] and not self._site.on_hold
            if luck.random() < leaves or not waits and (not self._site.fails or luck.random() < 0.3):
                break
            self._clock.wait(11 * 60)
        else:
            self._tell('answers that never arrive', self._site.state())
        for name in [*self._pending]:
            if name in self._site.done or answers.row_of(computer.col, answers.answer_of(self._site.answers[name])):
                self._waiting.subtract(self._pending.pop(name)[1])
        self._note(computer, changed(computer.col, started))

    def _see(self, said: dict[str, Any]) -> None:
        """The cards that the site has for today are those of Anki, in its order, but for the steps of minutes."""
        self.done['decks sent'] += 1
        col = self._sending.col
        steps = set(col.db.list(f'select id from cards where queue = {answers.IN_STEPS}'))
        there, here = ([card for card in cards if card not in steps] for cards in (said['days'][0]['cards'], queue_of(col, DECK)))
        if there != here:
            self._tell('the cards of today', sorted({*there} ^ {*here}) or 'their order')

    # --- The reader ---

    def _sync(self, *devices: Device) -> None:
        for device in devices:
            self._web.sync(device)
            mine, others = self._heard[device], self._heard['web']
            for card, last in {**mine, **others}.items():
                mine[card] = others[card] = max(last, mine[card])
            self._see_today(device)

    def _see_today(self, device: Device) -> None:
        """The first look at a new day brings back what was put aside until then, and that is a change too."""
        self._twin.col.sched.deck_due_tree()
        aside = device.col.db.list('select id from cards where queue < -1')
        device.col.sched.deck_due_tree()
        back = {*aside} - {*device.col.db.list('select id from cards where queue < -1')}
        self._apart.update(card for card in back if self._heard[device][card] != self._last[card])

    def _note(self, device: Device, cards: Iterable[int]) -> None:
        """Those cards have just changed there. If it had missed another change of theirs, Anki's sync will keep one of the two."""
        for card in cards:
            if self._heard[device][card] != self._last[card]:
                self._apart.add(card)
            self._last[card] += 1
            self._heard[device][card] = self._last[card]

    def _done_in(self, device: Device, since: int, touched: Iterable[int] = ()) -> set[int]:
        """After doing the same there and in the twin. More cards change than the ones touched: Anki also puts aside those of the note."""
        here, right = (changed(each.col, since) for each in (device, self._twin))
        missed = lambda card: self._heard[device][card] != self._last[card] or self._waiting[card] > 0
        unlike = self._apart | self._dated | self._late
        others = here ^ right
        if not any(missed(card) or card in unlike for card in touched):
            others = {*filter(missed, others)}
        self._apart |= others
        self._note(device, here)
        return here

    def _review(self, card: int, device: Device | None) -> None:
        """Until it leaves its steps of minutes. With no device, on the site."""
        col, place = self._twin.col, self._name(device)
        for _ in range(4):
            self._see_today(device or self._twin)
            now, started = col.db.first('select queue, odid from cards where id = ?', card), int(time.time())
            # It may have been deleted or put aside since the morning. And a preview has no interval to tell.
            if not now or now[0] < 0 or (now[1] and not device):
                return
            if device and not device.col.db.scalar('select 1 from cards where id = ? and did in (select id from decks)', card):
                return  # it was in a filtered deck that has been deleted, and Anki shows it no more
            rating = self._luck.choices((1, 2, 3, 4), (14, 8, 70, 8))[0]
            press(col, card, rating)
            self.done[place] += 1
            self._log[card].append((self._day, place, rating))
            kind, queue = col.db.first('select type, queue from cards where id = ?', card)
            if device:
                press(device.col, card, rating)
                self._done_in(device, started, [card])
                if any(card == each for each, _ in self._pending.values()):
                    self._late.add(card)
            else:
                at, interval = col.db.first('select id, ivl from revlog where cid = ? order by id desc limit 1', card)
                steps = kind in (answers.LEARNING, answers.RELEARNING)
                name = self._site.give(card=card, at=at, rating=rating, interval=interval, steps=steps)
                self._pending[name] = card, changed(col, started)
                self._given.append(card)
                self._waiting.update(self._pending[name][1])
            self._clock.wait(self._luck.randrange(8, 40))
            if queue != answers.IN_STEPS:
                return
            self._clock.wait(11 * 60)

    def _by_hand(self, device: Device) -> None:
        """What a reader does to some cards of the deck, half of the times to those with an answer that Anki does not have."""
        luck, col, name = self._luck, device.col, self._luck.choice(BY_HAND)
        if name == 'options' and device is not self._computer:
            return
        self._see_today(device)
        # This one may not know that a card was deleted, or that there is another filtered deck.
        there = {*self._twin.col.db.list('select id from cards')}
        known = {each['name'] for each in col.decks.all() if each['dyn']}
        which = {'unsuspend': f'queue = {answers.SUSPENDED}', 'empty': 'odid != 0'}.get(name, 'odid = 0')
        cards = [card for card in col.db.list(f'select id from cards where {which} order by id') if card in there]
        if name != 'empty':
            cards = [card for card in cards if card in self._in_deck(col)]
        some = [card for card in cards if self._waiting[card]] if luck.random() < 0.5 else []
        if name not in ('empty', 'options'):
            cards = luck.sample(some or cards, min(len(some or cards), 1 if name in ('delete', 'edit') else 3))
        if not cards:
            return
        note = col.db.scalar('select nid from cards where id = ?', cards[0])
        to, date = luck.choice([*OPTIONS]), f'{luck.randrange(9)}{luck.choice(("", "!"))}'
        counts, (deck, options) = luck.random() < 0.5, luck.choice(CHANGES_OF_OPTIONS)
        number, started = self.done['by hand'], int(time.time())

        def edit(col: Collection) -> None:
            edited = col.get_note(note)
            edited['Back'] = f'edited {number}'
            col.update_note(edited)

        def gather(col: Collection) -> None:
            filtered = col.sched.get_or_create_filtered_deck(0)
            filtered.name, filtered.config.reschedule = f'{DECK}::Filtered {number}', name == 'filter'
            del filtered.config.search_terms[:]
            filtered.config.search_terms.add(search=f'cid:{",".join(map(str, cards))}', limit=99)
            col.sched.add_or_update_filtered_deck(filtered)

        do = {
            'suspend': lambda col: col.sched.suspend_cards(cards),
            'unsuspend': lambda col: col.sched.unsuspend_cards(cards),
            'bury': lambda col: col.sched.bury_cards(cards),
            'move': lambda col: col.set_deck(cards, col.decks.id(to)),
            'delete': lambda col: col.remove_notes([note]),
            'forget': lambda col: col.sched.schedule_cards_as_new(cards, restore_position=True, reset_counts=counts),
            'date': lambda col: col.sched.set_due_date(cards, date),
            'filter': gather,
            'preview': gather,
            'empty': lambda col: col.decks.remove([each['id'] for each in col.decks.all() if each['name'] in known]),
            'edit': edit,
            'flag': lambda col: col.set_user_flag_for_cards(2, cards),
            'options': lambda col: set_options(col, deck, **options),
        }[name]
        try:
            do(col)
        except AnkiException:
            return  # there is nothing to put in that filtered deck
        with contextlib.suppress(AnkiException):  # what this device has put there can be aside until tomorrow in the twin
            do(self._twin.col)
        self.done['by hand'] += 1
        if name == 'preview' and all(each.db.scalar('select odid from cards where id = ?', cards[0]) for each in (col, self._twin.col)):
            press(col, cards[0], 3)
            press(self._twin.col, cards[0], 3)
        if name in ('forget', 'date'):
            self._dated.update(cards)
        if name in ('move', 'unsuspend', 'preview', 'empty', 'options'):
            # An answer that comes later finds its card, or the others of the note, in another place or with other options.
            self._apart |= self._family(changed(self._twin.col, started)) & self._family(card for card, _ in self._pending.values())
        for card in self._done_in(device, started, cards if name != 'options' else ()):
            if name != 'options':
                self._log[card].append((self._day, self._name(device), name))
        if name == 'options':
            self._sync(self._computer, self._phone)  # one that has the options of before gives other dates
        self._clock.wait(30)

    def _family(self, cards: Iterable[int]) -> set[int]:
        """Those, and the other cards of their notes."""
        notes = f'select nid from cards where id in ({",".join(map(str, cards))})'
        return {*self._twin.col.db.list(f'select id from cards where nid in ({notes})')}

    def _in_deck(self, col: Collection) -> set[int]:
        return {*col.db.list(f"select id from cards where did in (select id from decks where name like '{DECK}%')")}

    def _name(self, device: Device | None) -> str:
        return 'computer' if device is self._computer else 'phone' if device else 'site'

    def _days_ahead(self) -> Iterator[int]:
        """The days when they review. Now and then they skip one."""
        while self._day < self._days:
            yield self._day
            skip = self._luck.choice((1, 1, 1, 1, 1, 2))
            self._day += skip
            self._clock.pass_days(skip, hour=self._luck.choice((3, 8, 10, 13, 20, 23)))  # Anki's day changes at four

    def play(self) -> None:
        luck, computer, phone = self._luck, self._computer, self._phone
        away = without = compared = on_hold = 0
        for day in self._days_ahead():
            for each in (computer, phone):
                self._see_today(each)
            # For days or weeks they do not open the computer, or they do without the add-on.
            away = max(away - 1, 0) or (luck.randrange(4, 20) if luck.random() < 0.06 else 0)
            without = max(without - 1, 0) or (7 if luck.random() < 0.05 else 0)
            # And the site stops what goes into Anki, for all its readers.
            on_hold = max(on_hold - 1, 0) or (luck.randrange(2, 12) if luck.random() < 0.05 else 0)
            self._site.on_hold = on_hold > 0
            opens, walks = not away and luck.random() < 0.8, luck.random() < 0.7
            due = sorted(queue_of(self._twin.col, DECK))  # their order hangs on seconds, and a seed has to do the same each time
            due = luck.sample(due, min(len(due), 45))
            if walks and luck.random() < 0.9:
                self._sync(phone)
                if isinstance(phone, Computer):
                    self._rounds(phone)
            if opens:
                self._sync(computer)
                if not without:
                    self._rounds(computer)
            for n, place in enumerate(luck.sample((None, computer, phone), 3)):
                if place is computer and not opens or place is phone and not walks:
                    continue
                self._clock.wait(luck.randrange(60, 3600))  # of two changes in the same second, each device would keep its own
                for card in due[n * 15 : (n + 1) * 15]:
                    # Only a few of those that Anki does not know about yet are answered in another place too.
                    self._review(card, None if self._waiting[card] and luck.random() < 0.8 else place)
                for _ in range(luck.randrange(4) if place else 0):
                    self._by_hand(place)
                if place is computer or place is phone and luck.random() < 0.85:
                    self._sync(place)
            if opens and not without and luck.random() < 0.5:
                self._sync(computer)
                self._rounds(computer)
                self._sync(computer)
            self.done['days'] += 1
            if day - compared >= 8:
                compared = day
                self._compare()
        self._compare()
        self._check_database()

    # --- What is right ---

    def _tell(self, what: str, details: Any) -> None:
        self.wrong.append({'day': self._day, 'what': what, 'details': details})

    def _compare(self) -> None:
        """Once everything has arrived everywhere. From there on, the twin goes on from what the reader has."""
        self._site.on_hold = False
        self._sync(self._phone, self._computer)
        self._rounds(self._computer, leaves=0)
        self._sync(self._computer, self._phone)
        self._twin.col.sched.deck_due_tree()
        (cards, rows), (twins, right) = ((look(each.col), histories(each.col)) for each in (self._computer, self._twin))
        if cards.keys() != twins.keys():
            self._tell('not the same cards', sorted(cards.keys() ^ twins.keys()))
        if cards != (there := look(self._phone.col)):
            self._tell('the phone and the computer do not agree', [card for card in cards if cards[card] != there.get(card)])
        for card in self._given:
            if card in self._apart | self._dated | self._late:
                self._apart |= self._family([card]) - {card}  # what an answer does to them depends on how its card was
        for card in sorted(cards.keys() & twins.keys()):
            self.done['cards compared'] += 1
            differ: dict[str, Any] = {}
            pairs = [*zip(right[card], rows[card])]
            if len(right[card]) != len(rows[card]) or any(abs(a[0] - b[0]) > 2 or a[1] != b[1] for a, b in pairs):
                differ['answers'] = 'lost, doubled or changed'
            elif card in self._apart | self._dated:
                self.done['only their history'] += 1
            elif card in self._late:
                self.done['late'] += 1
                differ = self._differ_late(card, twins[card], cards[card], rows[card])
            else:
                if not all(is_same_interval(a, b) for a, b in pairs):
                    differ['intervals'] = [pair for pair in pairs if not is_same_interval(*pair)]
                for column in COMPARED:
                    twin, ours = twins[card].get(column), cards[card].get(column)
                    if not is_same(column, twin, ours):
                        differ[column] = twin, ours
            if differ:
                about = {'deck': self._computer.col.decks.name(cards[card]['did']), 'twin and ours': differ, 'done': self._log[card][-8:]}
                self._tell(f'card {card}', {**about, 'histories': (right[card][-5:], rows[card][-5:])})
        self._excused |= self._apart | self._dated
        for each in (self._apart, self._dated, self._late, self._given):
            each.clear()
        self._twin.start_from(self._computer)

    def _differ_late(self, card: int, twin: dict[str, Any], ours: dict[str, Any], rows: list[tuple[int, ...]]) -> dict[str, Any]:
        """The date is that of the last answer in Anki, which did not know of the one before. All of them count for the rest."""
        pairs = {'reps': (twin['reps'], ours['reps'])}
        if has_beginning(rows):
            found = self._computer.col.compute_memory_state(card)
            pairs |= {'s': (found.stability, ours.get('s')), 'd': (found.difficulty, ours.get('d'))}
        if ours['type'] == answers.REVIEW:
            # Looking at a card in a filtered deck leaves a row with no interval, and the card as it was.
            pairs['ivl'] = next((ivl for *_, ivl, _ in reversed(rows) if ivl), 0), ours['ivl']
            if twin['type'] == answers.REVIEW:
                pairs['answered on'] = twin['due'] - twin['ivl'], ours['due'] - ours['ivl']
        return {name: pair for name, pair in pairs.items() if not is_same(name, *pair)}

    def _check_database(self) -> None:
        """Anki finds nothing to repair, but for what its own sync leaves when it has to choose between two devices."""
        col = self._computer.col
        everything = lambda: {(table, row[0]): row for table in ('cards', 'notes', 'revlog') for row in col.db.all(f'select * from {table}')}
        before = everything()
        problems, _ = col.fix_integrity()
        after = everything()
        repaired = {key for key in before.keys() | after.keys() if before.get(key) != after.get(key)}
        if repaired := repaired - {('cards', card) for card in self._excused}:
            self._tell('Check Database repairs something', [problems, sorted(repaired)])


def main(seed: int, days: int, folder: Path) -> None:
    web = AnkiWeb(folder / 'web')
    try:
        months = Months(seed, days, folder)
        months.begin(web)
        months.play()
    finally:
        web.close()
    (folder / 'report.json').write_text(json.dumps({'done': months.done, 'wrong': months.wrong}, ensure_ascii=False))


if __name__ == '__main__':
    main(int(sys.argv[1]), int(sys.argv[2]), Path(sys.argv[3]))
