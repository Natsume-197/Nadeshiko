"""
Writes in Anki the answers that the reader gave on the site to the cards of their deck, each with its real date and the
interval they were told.

Anki does it itself. The card is put as it was before the answer, with its last review as many days ago as it was then;
Anki answers it, and writes the card and its row of the history as it always does; then the date goes back to where it
belongs. SQL only reads, so one Ctrl+Z takes it all back, and what the reader could undo before is still there.
"""

from __future__ import annotations

import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any

from anki.cards import Card, FSRSMemoryState
from anki.collection import Collection, OpChanges
from anki.utils import ids2str

DAY = 86_400
HOUR = 3600
LONGEST = 36_500
NEW, LEARNING, REVIEW, RELEARNING = range(4)
SUSPENDED = -1
IN_STEPS, IN_STEPS_OF_DAYS = 1, 3
BUTTONS = ('again', 'hard', 'good', 'easy')
ANSWERED = 'ease > 0 and (type != 3 or factor != 0)'
"""Of the rows of the history: the rest are previews, and dates that somebody or something changed."""
BY_HAND = 4
"""The type of the rows that "Forget" and "Set Due Date" leave. Those of the first have no factor."""


@dataclass
class Answer:
    id: str
    card: int
    at: int
    """Milliseconds since 1970."""
    rating: int
    interval: int
    """What the reader was told: days, or seconds below zero."""
    steps: bool
    """Whether the card stays in its steps, which can last for days."""
    ms: int
    row: int = 0
    """Its number in the history of Anki, once it is there."""


def answer_of(sent: Mapping[str, Any]) -> Answer:
    answer = Answer(*(sent[name] for name in ('id', 'card', 'at', 'rating', 'interval', 'steps', 'ms')))
    if not 1 <= answer.rating <= 4 or not answer.interval or not -LONGEST * DAY <= answer.interval <= LONGEST:
        raise ValueError('an answer that Anki could not have given')
    return answer


def is_too_late(col: Collection, answers: Sequence[Answer]) -> bool:
    """
    The study day ends so soon that Anki would write a step of minutes as "tomorrow": they go in the next one. Longer steps
    do not wait, or in the evening their turn would never come.
    """
    left = col.sched.day_cutoff - time.time()
    return any(left <= -answer.interval <= HOUR for answer in answers)


def row_of(col: Collection, answer: Answer) -> int | None:
    """Its number, if it is in the history already: written here before, or by another computer. See `_free`."""
    at = answer.at
    while row := col.db.first('select cid, ease from revlog where id = ?', at):
        if list(row) == [answer.card, answer.rating]:
            return at
        at += 1
    return None


def write(col: Collection, answers: Sequence[Answer], label: str) -> OpChanges:
    """All of them or none, in one step of Anki's undo. Their cards have to be there."""
    undo = 0

    def everything() -> None:
        nonlocal undo
        undo = col.add_custom_undo_entry(label)
        writing = _Writing(col, answers)
        for answer in sorted(answers, key=lambda each: each.at):  # the last one of a note says what is put aside
            writing.one(answer)
            # Each time: Anki keeps thirty steps, and an answer takes up to six.
            col.merge_undo_entries(undo)
        for deck in writing.give_back():
            col._backend.update_deck(deck)
            col.merge_undo_entries(undo)

    try:
        # Besides, one wait for the disk instead of six for each answer.
        col.db.transact(everything)
    except Exception:
        # The rows are gone, but Anki still has the steps to undo them. Any statement that is not a select clears them.
        col.db.execute('pragma user_version')
        raise
    return col.merge_undo_entries(undo)


def at_home(card: Card) -> Card:
    """Out of the filtered deck where it may be, as when Anki empties one."""
    if card.odid:
        card.did, card.due, card.odid, card.odue = card.odid, card.odue or card.due, 0, 0
        if card.queue >= 0:
            card.queue = queue_of(card.type, card.due)
    return card


def queue_of(kind: int, due: int) -> int:
    """That of a card that nothing puts aside."""
    if kind in (NEW, REVIEW):
        return kind  # they share their number
    return IN_STEPS if due > 1_000_000_000 else IN_STEPS_OF_DAYS


def set_memory(col: Collection, card: Card) -> None:
    """From the whole history of the card. One that has none keeps what it had."""
    if col.get_config('fsrs', False):
        found = col.compute_memory_state(card.id)
        if found.stability:
            card.memory_state = FSRSMemoryState(stability=found.stability, difficulty=found.difficulty)
        card.desired_retention = found.desired_retention
        card.decay = found.decay


class _Writing:
    def __init__(self, col: Collection, answers: Sequence[Answer]) -> None:
        self._col = col
        # What the reader had put aside before this. An answer of today puts aside the other cards of its note too.
        ids = ids2str(answer.card for answer in answers)
        self._aside = {
            card: (queue, changed)
            for card, queue, changed in col.db.execute(f'select id, queue, mod from cards where id in {ids} and queue < 0')
        }
        self._spent: dict[int, list[int]] = {}

    def one(self, answer: Answer) -> None:
        col, card = self._col, at_home(self._col.get_card(answer.card))
        seconds = answer.at // 1000
        days = (self._study_date(time.time()) - self._study_date(seconds)).days
        # For the memory, Anki counts blocks of 24 hours back from the end of the study day. From the end of that one to the
        # end of this one there is an hour more or less than those days, when the clocks have changed in between. Even today.
        end = self._end_of_day(seconds)
        since = col.sched.day_cutoff - end if days >= 0 else 0
        days = max(days, 0)  # by the clock of the site, it can be of tomorrow
        earlier, later = self._history(card.id, answer.at)
        now, others = at_home(col.get_card(card.id)), self._queues_of_note(card)

        if later:
            _put_back_in_time(card, earlier, later, col.sched.today, col.sched.day_cutoff)
        last = card.last_review_time or (earlier[-1][0] // 1000 if earlier else None)
        if last and card.type != NEW:
            card.last_review_time = last + since
        if card.queue < 0:
            card.queue = queue_of(card.type, card.due)  # it was not aside when it was answered
        if card.type == REVIEW or card.queue == IN_STEPS_OF_DAYS:
            card.due += days
        kind, queue = card.type, card.queue
        col.update_card(card)

        states = col._backend.get_scheduling_states(card.id)
        chosen = getattr(states, BUTTONS[answer.rating - 1])
        _tell(chosen, states, answer)
        answer.row = self._free(answer.at)
        card = col.get_card(card.id)
        card.start_timer()
        call = col.sched.build_answer(card=card, states=states, rating=answer.rating - 1)
        call.new_state.CopyFrom(chosen)
        call.answered_at_millis, call.milliseconds_taken = answer.row, answer.ms
        col.sched.answer_card(call)

        if later:
            # Anki did not know of it, and has had its say since: its date stays.
            done = now
            if done.type != NEW:
                done.reps += 1
                done.lapses += kind == REVIEW and answer.rating == 1
                done.last_review_time = max(done.last_review_time or 0, seconds)  # what came next can be a date by hand
        else:
            done = col.get_card(card.id)
            if answer.steps:
                self._put_step(done, answer, end, days)
            else:
                done.due -= days
            before, changed = self._aside.get(card.id, (0, 0))
            if before == SUSPENDED or (before and changed > seconds):
                done.queue = before
        col.update_card(done)
        if later and done.type != NEW:
            set_memory(col, done)  # once the card is there: without enough history, Anki takes it from the interval
            col.update_card(done)
        if days:
            self._show_again(others)
            spent = self._spent.setdefault(card.did, [0, 0, 0])
            spent[0] += queue == 0
            spent[1] += queue in (2, IN_STEPS_OF_DAYS)
            spent[2] += min(answer.ms, card.time_limit())

    def give_back(self) -> list[Any]:
        """The decks, without what answers of other days have taken from today's limits. `update_stats` would clear the undo."""
        decks: dict[int, Any] = {}
        for deck_id, (new, reviews, ms) in self._spent.items():
            for each in [deck_id, *(parent['id'] for parent in self._col.decks.parents(deck_id))]:
                deck = decks[each] = decks.get(each) or self._col._backend.get_deck(each)
                deck.common.new_studied -= new
                deck.common.review_studied -= reviews
                deck.common.milliseconds_studied -= ms
        return list(decks.values())

    def _history(self, card: int, at: int) -> tuple[list[list[int]], list[int] | None]:
        """The answers that Anki had when this one was given, since the card was last forgotten, and what came next in Anki."""
        earlier: list[list[int]] = []
        for row in self._col.db.all(
            f'select id, ivl, type, lastIvl, factor from revlog where cid = ? and ({ANSWERED} or type = {BY_HAND}) order by id',
            card,
        ):
            if row[0] > at:
                return earlier, row
            if row[2] != BY_HAND:
                earlier.append(row)
            elif not row[4]:
                earlier = []
        return earlier, None

    def _put_step(self, card: Card, answer: Answer, end: int, days: int) -> None:
        """As Anki does at the time of the answer: a step that ends on another study day is for all of that day."""
        at, seconds = answer.at // 1000, _seconds(answer)
        left = end - at
        same_day = seconds < left
        card.due = at + seconds if same_day else self._col.sched.today - days + (seconds - left) // DAY + 1
        if card.queue != SUSPENDED:  # it has just become a leech
            card.queue = IN_STEPS if same_day else IN_STEPS_OF_DAYS

    def _queues_of_note(self, card: Card) -> dict[int, int]:
        return dict(self._col.db.all('select id, queue from cards where nid = ? and id != ?', card.nid, card.id))

    def _show_again(self, queues: Mapping[int, int]) -> None:
        """An answer of another day does not put aside the other cards of its note today."""
        back = []
        for card_id, queue in queues.items():
            card = self._col.get_card(card_id)
            if card.queue != queue:
                card.queue = queue
                back.append(card)
        if back:
            self._col.update_cards(back)

    def _free(self, at: int) -> int:
        """If the number is taken, Anki would use the largest plus one, which has the date of today. Ours is the next free one."""
        while self._col.db.scalar('select 1 from revlog where id = ?', at):
            at += 1
        return at

    def _end_of_day(self, seconds: int) -> int:
        """Of the study day of that moment, as Anki reckoned it then: with the clocks of then, even if they change that night."""
        now = datetime.fromtimestamp(seconds).astimezone()
        end = now.replace(hour=self._col.get_config('rollover', 4), minute=0, second=0, microsecond=0)
        return int((end if end > now else end + timedelta(days=1)).timestamp())

    def _study_date(self, seconds: float) -> date:
        return (datetime.fromtimestamp(seconds) - timedelta(hours=self._col.get_config('rollover', 4))).date()


def _put_back_in_time(card: Card, earlier: list[list[int]], later: list[int], today: int, cutoff: int) -> None:
    """
    The card as it was, as far as its history says. What Anki did next decides: a row of learning after one of review
    would make it forget all that came before.
    """
    at, interval, kind, *_ = earlier[-1] if earlier else (0, later[3], REVIEW, 0, 0)
    if interval <= 0 and not earlier:
        card.type, card.queue, card.due, card.ivl, card.lapses = NEW, 0, card.original_position or 0, 0, 0
        card.memory_state = None
        return
    if later[2] == 0:
        card.type = LEARNING
    elif later[2] == 2:
        card.type = REVIEW if interval > 0 else RELEARNING
    else:
        # A step can last for days too, but a card has no interval of its own until it leaves its first ones.
        card.type = REVIEW if interval > 0 and later[3] > 0 else LEARNING if kind == 0 else RELEARNING
    card.last_review_time = at // 1000 or None
    if card.type == REVIEW:
        card.queue, card.ivl = 2, interval
        card.due = today - max((cutoff - at // 1000) // DAY, 0) + interval if at else today
    else:
        card.queue, card.due, card.left = IN_STEPS, at // 1000 + 60, card.left or 1


def _tell(chosen: Any, states: Any, answer: Answer) -> None:
    """Puts in the answer that Anki has ready what the reader was told on the site."""
    now = chosen.normal
    kind = now.WhichOneof('kind')
    review = now.relearning.review if kind == 'relearning' else now.review
    learning = now.relearning.learning if kind == 'relearning' else now.learning
    given = review if kind == 'review' else learning
    memory = type(given.memory_state)() if given.HasField('memory_state') else None  # there is none with FSRS off
    if memory is not None:
        memory.CopyFrom(given.memory_state)

    if not answer.steps:
        if kind != 'review':
            out = type(review)()
            out.CopyFrom(review if kind == 'relearning' else states.easy.normal.review)
            now.review.CopyFrom(out)
        given = now.review
        given.scheduled_days = answer.interval
    else:
        if kind == 'review':
            # Anki would let it out of its steps, and the site did not.
            if states.current.normal.WhichOneof('kind') in ('review', 'relearning'):
                out = type(review)()
                out.CopyFrom(review)
                now.relearning.review.CopyFrom(out)
                learning = now.relearning.learning
            else:
                learning = now.learning
            learning.remaining_steps = 1
        given = learning
        given.scheduled_secs = _seconds(answer)
    if memory is not None:
        given.memory_state.CopyFrom(memory)


def _seconds(answer: Answer) -> int:
    return answer.interval * DAY if answer.interval > 0 else -answer.interval
