from __future__ import annotations

import itertools
import unittest.mock

from support import DeckCase
from anki.cards import Card
from nadeshiko import journal
from nadeshiko.journal import Journal


class TakeBack(DeckCase):
    def setUp(self) -> None:
        super().setUp()
        self.journal = Journal(self.folder / journal.FOLDER)

    def write(self, *answers) -> int:
        """The number of the sync."""
        self.journal.write(self.col, answers, 'Answers')
        return self.journal.syncs()[0].number

    def take_back(self, number: int) -> None:
        """As it comes from the disk, which is all there is after a restart."""
        self.journal.take_back(self.col, next(sync for sync in self.journal.syncs() if sync.number == number))

    def card(self, *answers: tuple[float, int, int], kind: str = 'Mine') -> Card:
        card = self.add('猫', '犬', kind=kind).cards()[0]
        if answers:
            self.write(*(self.answer(card, *each) for each in answers))
        return self.col.get_card(card.id)

    def rows(self, card: Card) -> int:
        return self.col.db.scalar('select count() from revlog where cid = ?', card.id)

    def test_all_goes_back_to_what_it_was(self) -> None:
        self.kind('Two', ('A', 'B'), ['{{A}}', '{{B}}'])
        self.preset('new', bury=True)
        self.preset('lapse', leechFails=1, leechAction=0)
        new, review, fails, old = self.card(kind='Two'), self.card((20, 4, 12)), self.card((20, 4, 12)), self.card((40, 4, 12))
        self.press(old)
        before = self.everything()
        sync = self.write(
            *(self.answer(new, 0, 3, -600), self.answer(new, 0, 4, 9, minutes=1), self.answer(review, 5), self.answer(review, 0, 2, 30)),
            *(self.answer(fails, 3, 1, -600), self.answer(old, 2, 1, -600)),
        )
        self.assertEqual((fails.load(), fails.queue, fails.note().tags), (None, -1, ['leech']))
        self.assertEqual(new.note().cards()[1].queue, -2)
        self.assertEqual(self.today(), [1, 2])
        self.take_back(sync)
        self.assertEqual(self.everything(), before)
        self.assertFalse(self.col.undo_status().undo)
        self.assertTrue(self.col.fix_integrity()[1])

    def test_syncs_with_the_same_card_in_any_order(self) -> None:
        for order in itertools.permutations(range(3)):
            for start in ((), ((30, 4, 12),)):
                with self.subTest(order=order, start=bool(start)):
                    card = self.card(*start)
                    before, rows, today = self.state(card), self.rows(card), self.col.sched.today
                    told = [(9, 4, 6), (5, 1, 2), (1, 3, 15)]
                    syncs = [self.write(self.answer(card, *each)) for each in told]
                    left = dict(enumerate(told))
                    for number in order:
                        self.take_back(syncs[number])
                        del left[number]
                        self.assertEqual(self.rows(card), rows + len(left))
                        if left:
                            days, _, interval = left[max(left)]
                            self.assertEqual(self.state(card)[3:6], [today - days + interval, interval, rows + len(left)])
                    self.assertEqual(self.state(card), before)

    def test_what_the_reader_answered_since_keeps_its_date(self) -> None:
        card, other = self.card((30, 4, 12)), self.card((30, 4, 12))
        before = self.state(other)
        sync = self.write(self.answer(card, 9, 1, -600), self.answer(card, 9, 3, 2, minutes=10), self.answer(other, 9))
        self.press(card)
        there = self.state(card)
        self.take_back(sync)
        now = self.state(card)
        self.assertEqual((now[:5], now[5:7]), (there[:5], [there[5] - 2, there[6] - 1]))
        found = self.col.compute_memory_state(card.id)
        self.assertAlmostEqual(self.col.get_card(card.id).memory_state.stability / found.stability, 1, 2)
        self.assertEqual(self.state(other), before)

    def test_what_the_reader_moved_or_put_aside_since_stays_there(self) -> None:
        moved, suspended, forgotten, gone = (self.card((30, 4, 12)) for _ in range(4))
        before = [self.state(card) for card in (moved, suspended)]
        sync = self.write(*(self.answer(card, 9) for card in (moved, suspended, forgotten, gone)))
        deck = self.col.decks.id('Other')
        self.col.set_deck([moved.id], deck)
        self.col.sched.suspend_cards([suspended.id])
        self.col.sched.schedule_cards_as_new([forgotten.id], reset_counts=True)
        self.col.remove_notes([gone.nid])
        new = self.state(forgotten)
        self.take_back(sync)
        self.assertEqual(self.state(moved), [deck, *before[0][1:]])
        self.assertEqual(self.state(suspended), [*before[1][:2], -1, *before[1][3:]])
        self.assertEqual(self.state(forgotten), new)
        self.assertEqual([self.rows(card) for card in (forgotten, gone)], [2, 1])

    def test_ankiweb_has_to_hear_of_it_when_it_has_the_answers(self) -> None:
        card = self.card()
        sync = self.write(self.answer(card, 9))
        self.col.db.execute('update col set scm = 0, ls = 1')
        self.assertFalse(self.journal.syncs()[0].is_elsewhere(self.col))
        self.col.db.execute('update revlog set usn = 7')
        self.assertTrue(self.journal.syncs()[0].is_elsewhere(self.col))
        self.assertFalse(self.col.schema_changed())
        self.take_back(sync)
        self.assertTrue(self.col.schema_changed())

    def test_what_was_taken_back_is_known_and_not_there(self) -> None:
        card = self.card()
        answer = self.answer(card, 9)
        sync = self.write(answer)
        self.assertTrue(self.journal.syncs()[0].is_there(self.col))
        self.take_back(sync)
        self.assertFalse(self.journal.syncs()[0].is_there(self.col))
        self.assertEqual(self.journal.settle(self.col), {answer.id: answer.at})

    def test_nothing_stays_of_a_sync_that_failed(self) -> None:
        card = self.card()
        answer = self.answer(card, 9)
        self.col.remove_notes([card.nid])
        with self.assertRaises(Exception):
            self.write(answer)
        self.assertEqual(self.journal.syncs(), [])

    def test_anki_goes_off_before_and_after_writing(self) -> None:
        card, touched = self.card((30, 4, 12)), self.card((30, 4, 12))
        before, answers = self.everything(), [self.answer(card, 9), self.answer(touched, 9)]
        earlier = len(self.journal.syncs())
        with unittest.mock.patch.object(journal, 'write', side_effect=SystemExit), self.assertRaises(SystemExit):
            self.write(*answers)
        self.assertEqual(len(self.journal.syncs()), earlier + 1)
        self.journal.settle(self.col)
        self.assertEqual((len(self.journal.syncs()), self.everything()), (earlier, before))

        write, was = journal.write, self.state(card)
        with unittest.mock.patch.object(journal, 'write', side_effect=lambda *args: (write(*args), exit())), self.assertRaises(SystemExit):
            self.write(*answers)
        self.press(touched)  # before anybody has looked
        there = self.state(touched)
        self.journal.settle(self.col)
        [sync, *_] = self.journal.syncs()
        self.assertEqual([answer.row for answer in sync.answers], [answer.row for answer in answers])
        self.take_back(sync.number)
        self.assertEqual(self.state(card), was)
        self.assertEqual(self.state(touched)[:6], [*there[:5], there[5] - 1])

    def test_only_the_last_ones_stay(self) -> None:
        card = self.card()
        with unittest.mock.patch.object(journal, 'KEPT', 2):
            numbers = [self.write(self.answer(card, 9 - n)) for n in range(4)]
        self.assertEqual([sync.number for sync in self.journal.syncs()], numbers[:1:-1])
