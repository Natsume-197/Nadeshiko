"""
The process that `test_intervals.py` starts: cards with all kinds of options that somebody answers for years, on time, too
soon or late, in a real Anki. Of each answer it writes the card as the add-on tells it to the site, and what Anki offers
on each button: days, or seconds below zero. At the end, the card once more and its history, as a file of Anki has them.

    intervals.py <file>            a line of JSON for each card
"""

from __future__ import annotations

import heapq
import json
import random
import sys
import tempfile
from pathlib import Path
from typing import Any

from support import DAY
from anki.collection import Collection
from months import Clock
from nadeshiko.days import _rows, _setup

START = 1_798_000_000
"""A day of December 2026."""
YEARS = 6
ANSWERS = 9
CARDS = 3
"""Of each preset."""
BUTTONS = 'again', 'hard', 'good', 'easy'

OLD = [0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975, 0.031, 1.6474, 0.1367, 1.0461, 2.1072, 0.0793, 0.3246, 1.587, 0.2272, 2.8755]
FIVE = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621]
OWN = [0.2104, 1.4728, 2.0876, 8.3642, 6.9682, 0.7119, 3.4114, 0.0104, 1.6728, 0.1792, 0.8967, 1.5698, 0.0602, 0.302, 1.7822, 0.5846, 1.8402, 0.6168, 0.0923, 0.0696, 0.1611]
PRESETS: tuple[dict[str, Any], ...] = (
    {'steps': [1, 10], 'again': [10]},
    {'steps': [10], 'again': [10], 'retention': 0.85, 'days_from': 0},
    {'steps': [1, 10, 60], 'again': [0.5, 15, 1440], 'retention': 0.93, 'params': {'fsrsParams6': OWN}},
    {'steps': [30, 720], 'again': [10], 'retention': 0.97, 'days_from': 0},
    # Steps of days.
    {'steps': [1440], 'again': [1440]},
    {'steps': [1440, 4320], 'again': [], 'longest': 180},
    {'steps': [10, 10_080], 'again': [2880], 'days_from': 0},
    # Without them, a weak card comes back within hours, unless the weights are of an older FSRS.
    {'steps': [], 'again': []},
    {'steps': [], 'again': [], 'retention': 0.8, 'longest': 60, 'params': {'fsrsParams6': OWN}, 'days_from': 0},
    {'steps': [], 'again': [], 'params': {'fsrsWeights': OLD}},
    {'steps': [], 'again': [], 'params': {'fsrsParams5': FIVE}, 'days_from': 0},
    {'steps': [], 'again': [], 'params': {'fsrsParams6': [0 if n in (17, 18) else each for n, each in enumerate(OWN)]}},
    {'steps': [1, 10], 'again': [10], 'params': {'fsrsWeights': OLD, 'fsrsParams5': FIVE}},
    {'steps': [5], 'again': [], 'retention': 0.7, 'longest': 7},
    # Of the deck, and not of its preset.
    {'steps': [10], 'again': [10], 'of_deck': 82},
)


def play(presets: list[dict[str, Any]], days_from: int, clock: Clock, folder: Path) -> list[dict[str, Any]]:
    """Those in a collection whose days begin at that hour. The date only goes on, so all of its cards are answered at once."""
    clock.put(START)
    col = Collection(str(folder / f'{days_from}.anki2'))
    col.db.execute('pragma synchronous = off')
    for name, value in (('fsrs', True), ('rollover', days_from), ('loadBalancerEnabled', False)):
        col.set_config(name, value)
    said, next_ones = [], []
    for number, wanted in enumerate(presets):
        preset = col.decks.add_config(f'{number}')
        preset['new']['delays'], preset['lapse'] = wanted['steps'], preset['lapse'] | {'delays': wanted['again'], 'leechFails': 99}
        preset['desiredRetention'] = wanted.get('retention', 0.9)
        preset['rev']['maxIvl'] = wanted.get('longest', 36_500)
        preset.update(wanted.get('params', {}))
        col.decks.update_config(preset)
        deck = col.decks.get(col.decks.id(f'Deck {number}'))
        deck['conf'], deck['desiredRetention'] = preset['id'], wanted.get('of_deck')
        col.decks.save(deck)
        for _ in range(CARDS):
            note = col.new_note(col.models.by_name('Basic'))
            note['Front'] = f'{len(said)}'
            col.add_note(note, deck['id'])
            # Anki draws the days of a card from its number.
            card = 1_700_000_000_000 + 7919 * (len(said) + 100 * days_from)
            col.db.execute('update cards set id = ? where nid = ?', card, note.id)
            dice = random.Random(card)  # each its own, so that what changes in one leaves the others as they were
            heapq.heappush(next_ones, (START + dice.randrange(30 * DAY), card, len(said), dice))
            said.append({'dayStartHour': days_from, 'deck': _setup(col, deck['id']) | {'id': number}, 'answers': []})
    while next_ones:
        at, card, number, dice = heapq.heappop(next_ones)
        one = said[number]
        clock.put(at)
        found, states = col.get_card(card), col._backend.get_scheduling_states(card)
        row = _rows(col, found.did)[card]
        row[1] = one['deck']['id']  # Anki's own number says when it was made
        rating = dice.choices((1, 2, 3, 4), (25, 12, 53, 10))[0]
        one['answers'].append([at, col.sched.today, row, [_offer(getattr(states, button)) for button in BUTTONS], rating])
        found.start_timer()
        col.sched.answer_card(col.sched.build_answer(card=found, states=states, rating=rating - 1))
        found.load()
        # It comes at any hour of its day. A step of minutes has its own.
        ready = found.due if found.queue == 1 else col.sched.day_cutoff + (found.due - col.sched.today - 1) * DAY + dice.randrange(60, 80_000)
        again = at + max(5, int((ready - at) * dice.choice((1, 1, 1, 1, 0.2, 0.6, 1.5, 3)))) + dice.randrange(30)
        if len(one['answers']) < ANSWERS and again < START + YEARS * 365 * DAY:
            heapq.heappush(next_ones, (again, card, number, dice))
        else:
            one['last'] = _rows(col, found.did)[card]
            one['last'][1] = one['deck']['id']
            one['log'] = col.db.all('select id / 1000, ease, ivl, lastIvl, factor, type from revlog where cid = ? order by id', card)
    col.close()
    return said


def _offer(state: Any) -> int:
    normal = state.normal
    kind = normal.WhichOneof('kind')
    if kind == 'review':
        return normal.review.scheduled_days
    return -(normal.learning if kind == 'learning' else normal.relearning.learning).scheduled_secs


def main(file: Path) -> None:
    clock = Clock()
    with tempfile.TemporaryDirectory() as folder:
        said = [
            line
            for hour in (4, 0)
            for line in play([each for each in PRESETS if each.get('days_from', 4) == hour], hour, clock, Path(folder))
        ]
    file.write_text(''.join(f'{json.dumps(line, separators=(",", ":"))}\n' for line in said))


if __name__ == '__main__':
    main(Path(sys.argv[1]))
