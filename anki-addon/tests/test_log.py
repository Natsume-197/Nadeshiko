from __future__ import annotations

import time
import unittest.mock

from support import DAY, DeckCase, Site
from nadeshiko import log
from nadeshiko.jobs import Closed
from nadeshiko.log import PART, answers_of, parts_of, send_log


class TheLog(DeckCase):
    def setUp(self) -> None:
        super().setUp()
        self.card, self.has, self.site = self.add('猫').cards()[0], {}, Site(deck=self.answers)

    def row(self, days: float, ease: int = 3, ivl: int = 5, last: int = 4, kind: int = 1, factor: int = 2500, card=None) -> int:
        at = round((time.time() - days * DAY) * 1000)
        self.col.db.execute('insert into revlog values (?, ?, -1, ?, ?, ?, ?, 4000, ?)', at, (card or self.card).id, ease, ivl, last, factor, kind)
        return at

    def answers(self, method: str, path: str, body: dict) -> object:
        """A site that keeps what it is sent."""
        if method == 'POST':
            return {'parts': [part for part, mark, _ in body['parts'] if self.has.get(part) != mark]}
        self.has[body['part']] = body['mark']
        return None

    def send(self) -> list[list[int]]:
        """The answers of each part that went."""
        self.site.asked.clear()
        send_log(self.room, self.site, 7, self.col, self.deck, time.time() + 60)
        return [[at for at, *_ in body['answers']] for method, _, body in self.site.asked if method == 'PUT']

    def test_each_part_goes_once_and_the_newest_first(self) -> None:
        old, new = [self.row(95), self.row(94.9)], [self.row(1), self.row(0.9)]
        self.assertEqual(self.send(), [new, old] if new[0] // PART == new[1] // PART else [new[1:], new[:1], old])
        self.assertEqual(self.send(), [])
        last = self.row(0.5)
        [again] = self.send()
        self.assertEqual(again[-1], last)
        # One that comes late from a phone goes with the ones of its days.
        late = self.row(94.95)
        self.assertEqual(self.send(), [sorted([*old, late])])

    def test_what_goes_of_each_answer(self) -> None:
        at = self.row(3, 1, -600, 25, factor=2100)
        self.assertEqual(answers_of(self.col, self.deck, time.time(), at // PART), [[at, self.card.id, 1, -600, 25, 2100, 4000, 1]])

    def test_only_what_says_something_of_a_card_of_the_deck(self) -> None:
        self.row(5, card=self.add('secret', deck=self.col.decks.id('Private')).cards()[0])
        self.row(4, kind=3, factor=0)  # a look at it in a filtered deck
        self.row(3, 0, 9, kind=5)  # moved by FSRS
        by_hand = [self.row(2.02, 0, 0, kind=4, factor=0), self.row(2.01, 0, 30, kind=4)]  # "Forget" and "Set Due Date"
        crammed = self.row(2, kind=3)
        below = self.row(1.99, card=self.add('犬', deck=self.col.decks.id('Mining::Below')).cards()[0])
        self.assertEqual(sorted(at for part in self.send() for at in part), [*by_hand, crammed, below])

    def test_the_answers_from_later_than_the_copy_are_nobodys(self) -> None:
        self.row(-1)
        self.assertEqual(parts_of(self.col, self.deck, time.time()), [])

    def test_of_a_part_with_too_many_the_newest_go(self) -> None:
        given = [self.row(3 - n / 1000) for n in range(4)]
        with unittest.mock.patch.object(log, 'MOST', 3):
            [[_, _, count]] = parts_of(self.col, self.deck, time.time())
            self.assertEqual((count, self.send()), (3, [given[1:]]))

    def test_a_deck_without_answers(self) -> None:
        self.assertEqual(self.send(), [])
        self.assertEqual(self.site.bodies('deck/log'), [{'deck': 7, 'parts': []}])

    def test_it_stops_when_the_profile_closes(self) -> None:
        self.row(1)
        self.room.closed = True
        with self.assertRaises(Closed):
            self.send()
        self.assertEqual(self.has, {})
