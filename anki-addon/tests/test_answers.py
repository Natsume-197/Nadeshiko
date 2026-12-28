from __future__ import annotations

import os
import time
import unittest.mock
from datetime import datetime, timedelta, timezone

from support import DAY, DeckCase
from anki.cards import Card
from nadeshiko.answers import answer_of, is_too_late, row_of, write


def move_to(zone: str | None) -> None:
    os.environ.pop('TZ', None)
    if zone is not None:
        os.environ['TZ'] = zone
    time.tzset()
    time.sleep(1.1)  # Anki looks at the zone once a second


def zone_that_changed(ago: timedelta, hour: int) -> str:
    """One whose clocks went an hour forward, or back, that long ago. In half a year they go the other way."""
    changed = datetime.now(timezone.utc) - ago + timedelta(hours=max(-hour, 0))  # in its own hour, just before
    one, other = (f'{day.timetuple().tm_yday - 1}/{day:%H:%M}' for day in (changed, changed + timedelta(days=180)))
    return f'AAA0BBB-1,{one},{other}' if hour > 0 else f'AAA0BBB-1,{other},{one}'


can_move = unittest.skipUnless(hasattr(time, 'tzset'), 'Windows does not let a program move to another zone')


class Answers(DeckCase):
    def card(self, *answers: tuple[float, int, int]) -> Card:
        """New, or with those answers of the site: days ago, button and interval."""
        [card] = self.add('猫').cards()
        if answers:
            self.write(*(self.answer(card, *each) for each in answers))
        return self.col.get_card(card.id)

    def write(self, *answers) -> None:
        write(self.col, answers, 'Answers')

    def history(self, card: Card) -> list[list[int]]:
        return self.col.db.all('select ease, ivl, lastIvl, type from revlog where cid = ? order by id', card.id)

    def assertRemembers(self, card: Card) -> None:
        """What the card remembers is what Anki works out from its history."""
        card, found = self.col.get_card(card.id), self.col.compute_memory_state(card.id)
        self.assertAlmostEqual(card.memory_state.stability / found.stability, 1, 2)
        self.assertAlmostEqual(card.memory_state.difficulty / found.difficulty, 1, 2)

    def test_the_memory_of_a_card_with_no_beginning_follows_its_own_date(self) -> None:
        """Anki has no history to work it out from, and takes the interval: that of the card, not that of the late answer."""
        card = self.study(self.add('猫'), 20, due=self.col.sched.today)
        self.col.db.execute('update revlog set type = 1')
        self.press(card, 1), self.press(card, 3)
        self.write(self.answer(card, 2, interval=90))
        self.assertRemembers(card)

    def test_each_with_its_date_and_the_interval_the_reader_was_told(self) -> None:
        card = self.card()
        answers = [self.answer(card, 20, 4, 9), self.answer(card, 11, 3, 14), self.answer(card, 2, 2, 31)]
        self.write(*reversed(answers))
        self.assertEqual(self.history(card), [[4, 9, 0, 0], [3, 14, 9, 1], [2, 31, 14, 1]])
        self.assertEqual([answer.row for answer in answers], [answer.at for answer in answers])
        card.load()
        self.assertEqual((card.type, card.queue, card.due, card.ivl, card.reps), (2, 2, self.col.sched.today - 2 + 31, 31, 3))
        self.assertEqual(card.last_review_time, answers[2].at // 1000)
        self.assertRemembers(card)
        self.assertEqual(self.col.fix_integrity()[1], True)

    def test_steps_of_minutes_and_of_days(self) -> None:
        card = self.card((3, 1, -60))
        self.write(*(step := [self.answer(card, 3, 3, -600, minutes=2)]))
        card.load()
        self.assertEqual((card.type, card.queue, card.due), (1, 1, step[0].at // 1000 + 600))
        self.write(self.answer(card, 3, 3, -DAY, minutes=15))
        card.load()
        self.assertEqual((card.type, card.queue, card.due), (1, 3, self.col.sched.today - 2))
        self.write(self.answer(card, 1, 3, 4))
        card.load()
        self.assertEqual((card.type, card.queue, card.due, card.lapses), (2, 2, self.col.sched.today + 3, 0))
        self.assertEqual([row[1] for row in self.history(card)], [-60, -600, 1, 4])
        self.assertRemembers(card)

    def test_a_card_that_was_forgotten(self) -> None:
        card = self.card((20, 4, 12), (8, 1, -600))
        self.assertEqual((card.type, card.queue, card.lapses), (3, 1, 1))
        self.write(self.answer(card, 8, 3, 2, minutes=10))
        card.load()
        self.assertEqual((card.type, card.queue, card.due, card.ivl), (2, 2, self.col.sched.today - 6, 2))
        self.assertRemembers(card)

    def test_one_of_today_is_what_anki_does_and_one_of_another_day_leaves_today_alone(self) -> None:
        self.kind('Two', ('A', 'B'), ['{{A}}', '{{B}}'])
        self.preset('new', bury=True)
        there, here, before = (self.add('一', '二', kind='Two').cards() for _ in range(3))
        self.press(there[0], 4)
        self.assertEqual(self.today(), [1, 0])
        there[0].load()
        self.write(self.answer(here[0], 0, 4, there[0].ivl))
        same = lambda card: [*self.state(card)[1:10], *self.history(card)]
        self.assertEqual(same(here[0]), same(there[0]))
        self.assertEqual(same(here[1])[1], same(there[1])[1])  # put aside until tomorrow
        self.assertEqual(self.today(), [2, 0])
        self.write(self.answer(before[0], 1, 4, 9))
        before[1].load()
        self.assertEqual((before[1].queue, self.today()), (0, [2, 0]))

    def pair(self) -> list[Card]:
        """Of one note, both for today, in a deck where an answer puts aside the others of its note."""
        self.kind('Two', ('A', 'B'), ['{{A}}', '{{B}}'])
        self.preset('rev', bury=True)
        cards = self.add('一', '二', kind='Two').cards()
        self.write(*(self.answer(card, 9, 4, 9) for card in cards))
        return cards

    def test_what_the_last_one_puts_aside_is_what_stays_aside(self) -> None:
        first, second = self.pair()
        self.write(self.answer(first, 0), self.answer(second, 1, 3, 1))
        self.assertEqual(self.state(second)[2:4], [-2, self.col.sched.today])

    def test_a_card_put_aside_after_its_answer_was_not_aside_then(self) -> None:
        first, second = self.pair()
        self.col.sched.bury_cards([first.id])
        self.write(self.answer(first, 0, minutes=-5))
        self.assertEqual([self.state(card)[2] for card in (first, second)], [-3, -2])

    def test_one_step_takes_them_all_back(self) -> None:
        cards = [self.card((20, 4, 12)) for _ in range(20)]
        self.add('the last thing the reader did')
        before, undo = self.everything(), self.col.undo_status().undo
        self.write(*(self.answer(card, day, 3, 20 - day) for card in cards for day in (3, 1)))
        self.assertEqual(self.col.undo_status().undo, 'Answers')
        self.col.undo()
        self.assertEqual(self.everything(), before)
        self.assertEqual(self.col.undo_status().undo, undo)

    def test_all_or_none(self) -> None:
        card, gone = self.card((20, 4, 12)), self.card()
        lost = self.answer(gone, 1)
        self.col.remove_notes([gone.nid])
        before = self.everything()
        with self.assertRaises(Exception):
            self.write(self.answer(card, 2), lost)
        self.assertEqual(self.everything(), before)
        self.assertFalse(self.col.undo_status().undo)

    def test_the_date_of_a_later_answer_in_anki_stays(self) -> None:
        card = self.card((20, 4, 12))
        self.press(card)
        there = self.state(card)
        self.write(self.answer(card, 8, 1, -600), self.answer(card, 8, 3, 5, minutes=10))
        now = self.state(card)
        self.assertEqual((now[:5], now[5:7]), (there[:5], [there[5] + 2, there[6] + 1]))
        self.assertRemembers(card)

    def test_what_the_reader_did_by_hand_later_stays(self) -> None:
        forgotten, moved = self.card((20, 4, 12)), self.card((20, 4, 12))
        answers = self.answer(forgotten, 8), self.answer(moved, 8)
        self.col.sched.schedule_cards_as_new([forgotten.id], reset_counts=True)
        self.col.sched.set_due_date([moved.id], '40')
        there = self.state(forgotten), self.state(moved)
        self.write(*answers)
        self.assertEqual(self.state(forgotten), there[0])
        self.assertEqual(self.state(moved)[:5], there[1][:5])
        self.assertEqual([len(self.history(card)) for card in (forgotten, moved)], [3, 3])
        moved.load()
        self.assertEqual(moved.last_review_time, answers[1].at // 1000)
        # An answer after that begins again.
        self.write(self.answer(forgotten, 0, 4, 7))
        forgotten.load()
        self.assertEqual((forgotten.type, forgotten.ivl, forgotten.reps), (2, 7, 1))

    def test_a_card_in_steps_of_days_that_got_a_date_by_hand_later(self) -> None:
        card = self.card((9, 3, -3 * DAY))
        answer = self.answer(card, 5, 3, -3 * DAY)
        self.col.sched.set_due_date([card.id], '40')
        self.write(answer)
        self.assertEqual([row[3] for row in self.history(card)], [0, 0, 4])

    def test_what_the_reader_put_aside_stays_aside(self) -> None:
        suspended, buried = self.card((20, 4, 12)), self.card((20, 4, 12))
        self.col.sched.suspend_cards([suspended.id])
        self.col.sched.bury_cards([buried.id])
        self.write(self.answer(suspended, 1), self.answer(buried, 1))
        self.assertEqual([self.state(card)[2:4] for card in (suspended, buried)], [[-1, self.col.sched.today + 9], [-3, self.col.sched.today + 9]])

    def test_goes_home_from_a_filtered_deck(self) -> None:
        card = self.card((20, 4, 12))
        filtered = self.col.sched.get_or_create_filtered_deck(0)
        filtered.config.search_terms[0].search = f'cid:{card.id}'
        self.col.sched.add_or_update_filtered_deck(filtered)
        card.load()
        self.assertTrue(card.odid)
        self.write(self.answer(card, 1, 3, 25))
        self.assertEqual(self.state(card)[:5], [self.deck, 2, 2, self.col.sched.today + 24, 25])
        self.assertEqual(self.state(card)[8:10], [0, 0])

    def test_a_leech_is_suspended_and_tagged(self) -> None:
        self.preset('lapse', leechFails=1, leechAction=0)
        card = self.card((20, 4, 12), (5, 1, -600))
        self.assertEqual((card.queue, card.lapses, card.note().tags), (-1, 1, ['leech']))

    def test_without_fsrs(self) -> None:
        card = self.card((20, 4, 12))
        answer = self.answer(card, 3, 3, 30)
        self.col.set_config('fsrs', False)
        self.write(answer)
        self.assertEqual(self.state(card)[1:6], [2, 2, self.col.sched.today + 27, 30, 2])

    def test_is_found_again_and_takes_the_next_number_that_is_free(self) -> None:
        card, other = self.card(), self.card()
        one, two = self.answer(card, 3), self.answer(other, 3)
        two.at = one.at
        self.assertIsNone(row_of(self.col, one))
        self.write(one, two)
        self.assertEqual((one.row, two.row), (one.at, one.at + 1))
        self.assertEqual((row_of(self.col, one), row_of(self.col, two)), (one.row, two.row))

    def test_steps_that_would_end_tomorrow_wait_for_the_day_to_change(self) -> None:
        card = self.card()
        with unittest.mock.patch.object(time, 'time', return_value=self.col.sched.day_cutoff - 300):
            late = {interval: is_too_late(self.col, [self.answer(card, 0, 3, interval)]) for interval in (-60, -600, -2 * 3600, -DAY, 3)}
        self.assertEqual(late, {-60: False, -600: True, -2 * 3600: False, -DAY: False, 3: False})

    @can_move
    def test_a_change_of_clocks_since_the_answer(self) -> None:
        """Two of the same study day are as far from the ones before, also in the hour that the change takes to another day."""
        self.addCleanup(move_to, os.environ.get('TZ'))
        for hour in (1, -1):
            with self.subTest(hour=hour):
                move_to(zone_that_changed(timedelta(days=2), hour))
                self.setUp()
                noon, edge = self.card((12, 4, 5)), self.card((12, 4, 5))
                ago = 4 if hour > 0 else 3
                start = self.col.sched.day_cutoff - 4 * DAY + hour * 3600  # of the study day of three days ago
                answer = self.answer(edge, ago)
                answer.at = (start - hour * 1800) * 1000
                self.write(self.answer(noon, ago), answer)
                self.assertAlike(edge, noon)

    @can_move
    def test_a_change_of_clocks_the_same_day(self) -> None:
        """When the answer was given, the day was going to end an hour later than it does now, or an hour earlier."""
        self.addCleanup(move_to, os.environ.get('TZ'))
        for hour in (1, -1):
            with self.subTest(hour=hour):
                move_to(zone_that_changed(timedelta(hours=1), hour))
                self.setUp()
                noon, edge = self.card((12, 4, 5)), self.card()
                end = self.col.sched.day_cutoff + hour * 3600  # of today, as it was then
                before = self.answer(edge, 12, 4, 5)
                before.at = (end - (12 if hour > 0 else 13) * DAY - hour * 1800) * 1000
                self.write(before)
                self.write(self.answer(noon, 0, minutes=-120), self.answer(edge, 0, minutes=-120))
                self.assertAlike(edge, noon)

    def assertAlike(self, one: Card, other: Card) -> None:
        self.assertEqual(self.state(one)[1:7], self.state(other)[1:7])
        first, second = (self.col.get_card(card.id).memory_state.stability for card in (one, other))
        self.assertAlmostEqual(first / second, 1, 3)

    def test_what_anki_could_not_have_said(self) -> None:
        sent = {'id': 'a', 'card': 1, 'at': 1, 'rating': 3, 'interval': 5, 'steps': False, 'ms': 0}
        for change in ({'rating': 0}, {'rating': 5}, {'interval': 0}, {'interval': 40_000}):
            with self.assertRaises(ValueError):
                answer_of(sent | change)
