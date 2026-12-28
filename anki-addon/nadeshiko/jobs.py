"""
When the add-on works, and how a round of work reaches Anki.

`Jobs(work)` calls `work(anki)` in a thread of its own, one round at a time: after Anki opens and its own sync ends,
after each later sync, when the reader stops reviewing, and every five minutes. A round reads from top to bottom like any
script. What needs Anki goes through `anki.read` and `anki.change`, which wait until it is free and come back with the
answer; once the profile closes they raise Closed, and the round ends there.

When Anki comes to the front, and while the reader is choosing something on the site, the round is a glance: nothing has
happened in Anki since the last one, so it only has to see whether the site wants something.
"""

from __future__ import annotations

import contextlib
import threading
import time
from collections.abc import Callable
from concurrent.futures import Future
from functools import partial
from typing import Any, TypeVar

from anki.collection import Collection
from aqt import gui_hooks, mw
from aqt.operations import QueryOp, on_op_finished
from aqt.qt import QApplication, QTimer, qconnect

T = TypeVar('T')


def aside(work: Callable[[], T], done: Callable[[T], None], failed: Callable[[Exception], None]) -> None:
    """
    Something that waits for the network, away from the main thread; `done` or `failed` is called on it. The thread is a
    daemon and lets nothing out: Anki waits at its exit for any other, and shows an error window for what one lets out.
    QueryOp is not for this: until the answer comes, the browse window would show its rows empty.
    """

    def run() -> None:
        try:
            result = work()
        except Exception as error:
            tell = partial(failed, error)
        else:
            tell = partial(done, result)
        with contextlib.suppress(RuntimeError):  # the program is gone
            mw.taskman.run_on_main(tell)

    threading.Thread(target=run, name='nadeshiko', daemon=True).start()


GLANCES = 3
"""Seconds between them, while the reader is on the site."""


class Closed(Exception):
    """The profile closed in the middle. Nobody has to hear about it."""


def free() -> bool:
    """Anki is not working, asking something, or on its way out."""
    return bool(mw.col) and mw.isEnabled() and not mw.progress.busy() and not QApplication.activeModalWidget()


class Anki:
    """One opening of a profile, as a round of work sees it. Its methods are for the round's thread only."""

    def __init__(self) -> None:
        self.closed = False
        self.running = False
        self.glance = False
        self._answer: Future = Future()

    @property
    def reviewing(self) -> bool:
        """
        A card is on screen. A change now could turn it back to its question, and Ctrl+Z would take back ours instead of
        the reader's last answer. Leaving the review asks for a round, so whatever ends in a change can wait for that one.
        """
        return mw.state == 'review'

    def read(self, op: Callable[[Collection], T]) -> T:
        return self._ask(op, free, lambda result: None)

    def change(self, op: Callable[[Collection], T]) -> T:
        """
        Waits until no card is on screen. `op` returns what Anki's own changes return: OpChanges, or an object with
        `changes`. CollectionOp would do the same with a window in front of the reader when it takes over half a second.
        """
        return self._ask(op, lambda: free() and not self.reviewing, lambda result: on_op_finished(mw, result, None))

    def close(self) -> None:
        """On the main thread, like every change of `_answer`."""
        self.closed = True
        self._settle(self._answer, error=Closed())

    def _ask(self, op: Callable[[Collection], T], ready: Callable[[], bool], then: Callable[[T], None]) -> T:
        answer: Future = Future()

        def guarded(col: Collection) -> T:
            if self.closed:
                raise Closed
            return op(col)

        def done(result: T) -> None:
            # Before `then`, which calls other add-ons: one that fails would leave the round waiting for ever.
            self._settle(answer, result)
            then(result)

        def start() -> None:
            if self.closed:
                self._settle(answer, error=Closed())
            elif not ready():
                QTimer.singleShot(300, start)
            else:
                self._answer = answer
                failed = lambda error: self._settle(answer, error=error)
                QueryOp(parent=mw, op=guarded, success=done).failure(failed).run_in_background()

        mw.taskman.run_on_main(start)
        return answer.result()

    def _settle(self, answer: Future, result: Any = None, error: Exception | None = None) -> None:
        if answer.done():
            return
        if error:
            answer.set_exception(error)
        else:
            answer.set_result(result)


FIRST = 2
"""Seconds from a reason to work until the round, so that several reasons make one."""
REST = 10
"""Seconds between two rounds that only Anki coming to the front asks for."""
EVERY = 5 * 60
"""Seconds between two rounds that nothing asks for."""
FRESH = 60 * 60
"""Seconds since Anki synced, while it counts as up to date."""


class Jobs:
    def __init__(
        self,
        work: Callable[[Anki], None],
        failed: Callable[[Exception], None],
    ) -> None:
        """`failed` hears, on the main thread, of whatever `work` lets out."""
        self._work, self._failed = work, failed
        self._anki: Anki | None = None
        self._syncing = self._went_well = False
        self._synced = 0.0
        self._last_sign = self._last_round = self._not_before = self._attends_until = 0.0
        self._whole = False
        self._timer = QTimer(mw)
        self._timer.setSingleShot(True)
        qconnect(self._timer.timeout, self._look)
        always = QTimer(mw)
        qconnect(always.timeout, self.ring)
        always.start(EVERY * 1000)
        gui_hooks.profile_did_open.append(self._opened)
        gui_hooks.profile_will_close.append(self._closing)
        gui_hooks.sync_will_start.append(self._sync_starts)
        gui_hooks.sync_did_finish.append(self._sync_ended)
        gui_hooks.media_sync_did_start_or_stop.append(self._media_sync)
        gui_hooks.state_did_change.append(self._state_changed)
        gui_hooks.focus_did_change.append(self._focus_changed)

    @property
    def working(self) -> bool:
        return bool(self._anki and self._anki.running)

    @property
    def up_to_date(self) -> bool:
        """Anki has just heard what was done on the reader's other devices, or has nowhere to hear it from."""
        return not mw.pm.sync_auth() or 0 <= time.time() - self._synced < FRESH

    def ring(self, seconds: float = 0) -> None:
        """Asks for a round. All that is asked before it starts is the same round."""
        self._whole = True
        self._start_in(seconds)

    def attend(self, seconds: float) -> None:
        """For so long, or until this is called with 0, what the reader does on the site is seen here at once."""
        self._attends_until = time.monotonic() + seconds
        if seconds:
            self._start_in(GLANCES)

    def _start_in(self, seconds: float) -> None:
        wait = int(seconds * 1000)
        if self._anki and not 0 <= self._timer.remainingTime() <= wait:
            self._timer.start(wait)

    def hold(self, seconds: float) -> None:
        """No round until then: the site asked to be left alone."""
        self._not_before = time.monotonic() + seconds

    def _look(self) -> None:
        if not self._anki:
            return
        if (left := self._not_before - time.monotonic()) > 0:
            self._timer.start(int(left * 1000) + 1)
            return
        if self._anki.running or self._sync_goes_on() or not free():
            self._timer.start(1000)
            return
        anki = self._anki
        anki.running, anki.glance, self._whole = True, not self._whole, False
        aside(partial(self._work, anki), lambda _: self._ended(anki), lambda error: self._ended(anki, error))

    def _ended(self, anki: Anki, error: Exception | None = None) -> None:
        anki.running = False
        self._last_round = time.monotonic()
        if error and not isinstance(error, Closed) and not anki.closed:
            self._failed(error)
        if time.monotonic() < self._attends_until:
            self._start_in(GLANCES)

    def _opened(self) -> None:
        self._anki, self._syncing, self._last_round, self._synced = Anki(), False, 0.0, 0.0
        self._attends_until = 0.0
        self.ring(FIRST)

    def _closing(self) -> None:
        self._timer.stop()
        if self._anki:
            self._anki.close()
            self._anki = None
        QTimer.singleShot(3000, self._closed_or_not)

    def _closed_or_not(self) -> None:
        """A window with something unsaved lets the reader stay, and Anki tells nobody that it did not close."""
        if self._anki or not mw.col or not mw.isEnabled():
            return
        if free():
            self._opened()
        else:
            QTimer.singleShot(3000, self._closed_or_not)

    def _sync_starts(self) -> None:
        self._syncing, self._went_well, self._last_sign = True, False, time.monotonic()

    def _media_sync(self, running: bool) -> None:
        """Anki goes on with the files only after a sync that went well. It says that one ended also when it failed."""
        self._went_well = self._went_well or running

    def _sync_ended(self) -> None:
        self._syncing = False
        if self._went_well:
            self._synced = time.time()
        self.ring(FIRST)

    def _sync_goes_on(self) -> bool:
        """The same with a sync that the reader called off: it never ends. Half a minute without a sign of it is over."""
        if self._syncing and not free():
            self._last_sign = time.monotonic()
        return self._syncing and time.monotonic() - self._last_sign < 30

    def _state_changed(self, new: str, old: str) -> None:
        if old == 'review' and new != 'review':
            self.ring(FIRST)

    def _focus_changed(self, new: object, old: object) -> None:
        rested = self._last_round and time.monotonic() - self._last_round > REST
        if new and not old and rested and not self.working:
            self._start_in(0)
