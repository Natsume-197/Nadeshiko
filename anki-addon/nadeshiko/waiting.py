"""
The answers that the reader gave on the site to the cards of their decks: taking them, and writing them in Anki.

They wait on the site until the reader has stopped reviewing there, Anki knows what was done on their other devices, and no
card is on screen. The site hears which row of the history each one became, so none is lost or comes twice. The reader
said yes to all this on the site, when they chose each deck.
"""

from __future__ import annotations

import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from functools import partial
from typing import Any

from anki.collection import Collection, OpChanges

from .answers import Answer, answer_of, is_too_late, row_of
from .client import Client
from .jobs import Anki
from .journal import Journal, back_up
from .store import Store
from .texts import Told, say

MOST = 500
"""That the site gives at once."""
HELD = 9 * 60
"""Seconds. After ten minutes, the site offers what it gave to whichever Anki comes."""
AHEAD = 5 * 60
"""That the clock of the computer can be behind the site's."""


@dataclass
class Written:
    """`changes` is for Anki, and `new` how many there are."""

    changes: OpChanges = field(default_factory=OpChanges)
    new: int = 0
    results: list[dict[str, Any]] = field(default_factory=list)
    left: list[Answer] = field(default_factory=list)


class Waiting:
    """One for each opening of a profile."""

    def __init__(self, sent: Store, journal: Journal, backups: str) -> None:
        self._sent, self._journal, self._backups = sent, journal, backups
        self._held: list[Answer] = []
        self._held_at = 0.0
        self.count = 0
        """Those that are not in Anki, as far as the site knew."""
        self.why = ''
        """The name of the text that says why they wait, if the reader can do something."""

    def take(
        self, anki: Anki, site: Client, decks: Sequence[Mapping[str, Any]], up_to_date: bool, now: bool, on_hold: bool = False
    ) -> tuple[int, float | None]:
        """
        How many went into Anki, and in how many seconds there can be more. `now`: the reader has asked for it, so also if
        they were answering a moment ago. `on_hold`: for now the site gives none to anybody, whatever is done here.
        """
        self.count, self.why, came = sum(deck['answers'] for deck in decks), '', 0
        # Of a deck that has just been chosen, the site first has to hear which one of Anki it is.
        if on_hold or not any(deck['answers'] and deck['ankiId'] is not None for deck in decks):
            return came, None
        if not up_to_date:
            self.why = 'answers_sync'
            return came, None
        while not anki.reviewing:
            answers, wait = self._claim(site, now)
            if not answers:
                self.why = 'answers_soon' if wait else ''
                return came, wait
            written = anki.change(partial(self._write, answers))
            self._held = written.left
            if written.results:
                site.insist('POST', '/v1/addon/deck/answers/done', {'results': written.results})
                self.count = max(self.count - len(written.results), 0)
            came += written.new
            if written.left:
                self.why = 'answers_tomorrow'
                break
            if len(answers) < MOST:
                break
        return came, None

    def _claim(self, site: Client, now: bool) -> tuple[list[Answer], float | None]:
        """With none, for how many seconds more the reader may be answering."""
        wait = None
        if not 0 <= time.time() - self._held_at <= HELD:
            self._held = []
        if not self._held:
            self._held_at = time.time()
            given = site.ask('POST', '/v1/addon/deck/answers/claim', {'all': now})
            self._held, wait = [answer_of(each) for each in given['answers']], given['wait']
        return self._held, wait

    def _write(self, answers: Sequence[Answer], col: Collection) -> Written:
        """Inside an operation of Anki's, which may have waited for hours until the reader stopped reviewing."""
        return self.into(col, answers) if 0 <= time.time() - self._held_at <= HELD else Written()

    def into(self, col: Collection, answers: Sequence[Answer]) -> Written:
        """Those that are not there already. `results` has all but the ones that are left for tomorrow."""
        done = Written()
        known, new = self._journal.settle(col), []
        for answer in answers:
            if row := row_of(col, answer) or known.get(answer.id):
                done.results.append({'id': answer.id, 'row': row})
            elif col.db.scalar('select 1 from cards where id = ?', answer.card):
                new.append(answer)
            else:
                done.results.append({'id': answer.id, 'refused': 'gone'})
        if not new:
            return done
        if any(answer.at > (time.time() + AHEAD) * 1000 for answer in new):
            raise Told('clock')
        if is_too_late(col, new):
            done.left = new
            return done
        self.back_up(col)
        done.changes, done.new = self._journal.write(col, new, say('undo_answers')), len(new)
        done.results += [{'id': answer.id, 'row': answer.row} for answer in new]
        return done

    def back_up(self, col: Collection) -> None:
        """Before anything is written, once a day."""
        if self._sent.get('backup') != col.sched.today:
            back_up(col, self._backups)
            self._sent.set(backup=col.sched.today)
