from __future__ import annotations

import json
import os
import time
import unittest.mock
from datetime import datetime, timedelta

from support import DAY, DeckCase, Site
from nadeshiko import listing
from nadeshiko.days import _rows
from nadeshiko.jobs import Closed
from nadeshiko.listing import history, send_listing, words_of

NO_FIELDS = {'wordField': None, 'readingField': None}


class TheWholeDeck(DeckCase):
    def words(self, **fields) -> list[dict]:
        return words_of(self.col, self.deck, _rows(self.col, self.deck), NO_FIELDS | fields)

    def test_each_card_goes_with_its_word(self) -> None:
        cat, below = self.add('猫', 'ねこ', '猫だ'), self.add('犬', deck=self.col.decks.id('Mining::Below'))
        self.add('secret', deck=self.col.decks.id('Private'))
        found = self.words()
        self.assertEqual([(each['row'][0], each['note'], each['word'], each['reading'], each['wordId'], each['main']) for each in found], [
            (cat.cards()[0].id, cat.id, '猫', 'ねこ', None, True),
            (below.cards()[0].id, below.id, '犬', '', None, True),
        ])
        self.assertEqual(self.words(wordField='Sentence')[0]['word'], '猫だ')

    def test_the_notes_that_say_which_word_they_have(self) -> None:
        note = self.add('食べる')
        self.col.db.execute("update notes set guid = 'nadeshiko:1358280:たべる' where id = ?", note.id)
        [found] = self.words()
        self.assertEqual((found['word'], found['reading'], found['wordId']), ('食べる', 'たべる', 1358280))

    def test_of_a_note_with_two_cards_one_says_where_its_word_stands(self) -> None:
        self.kind('Two', self.FIELDS, ['{{Expression}}', '{{Sentence}}'])
        note = self.add('猫', '', '猫だ', kind='Two')
        main = lambda: [each['main'] for each in self.words()]
        self.assertEqual(main(), [True, False])
        self.col.sched.suspend_cards([note.cards()[0].id])
        self.assertEqual(main(), [False, True])
        self.col.sched.suspend_cards([note.cards()[1].id])
        self.assertEqual(main(), [True, False])

    def row(self, card, days: float, ease: int, ivl: int, last: int, kind: int = 1, factor: int = 2500, ms: int = 4000) -> None:
        """An answer of that many days ago, at noon of its study day."""
        noon = datetime.fromtimestamp(self.col.sched.day_cutoff) - timedelta(hours=12, days=days)
        self.gone = getattr(self, 'gone', 0) + 1
        self.col.db.execute('insert into revlog values (?, ?, -1, ?, ?, ?, ?, ?, ?)', round(noon.timestamp() * 1000) + self.gone, card.id, ease, ivl, last, factor, ms, kind)

    def history(self) -> dict[int, list[int]]:
        """By how many days ago."""
        today = (datetime.fromtimestamp(self.col.sched.day_cutoff - 1).date() - datetime(1970, 1, 1).date()).days
        if self.col.get_config('rollover'):
            today = (datetime.fromtimestamp(self.col.sched.day_cutoff - DAY).date() - datetime(1970, 1, 1).date()).days
        return {today - day: rest for day, *rest in history(self.col, self.deck, time.time() + DAY)}

    def done(self) -> dict[int, list[int]]:
        """The same without its buttons, its times and its hours."""
        return {day: rest[:9] for day, rest in self.history().items()}

    def test_what_was_done_on_each_day(self) -> None:
        cat, dog = self.add('猫').cards()[0], self.add('犬').cards()[0]
        other = self.add('secret', deck=self.col.decks.id('Private')).cards()[0]
        self.row(other, 40, 3, 5, 1)
        # It is met, and put off in its steps.
        self.row(cat, 60, 1, -60, -60, kind=0)
        self.row(cat, 60, 3, 4, -60, kind=0)
        self.row(dog, 60, 4, 4, 0, kind=0, ms=9000)
        # It comes back and is remembered, and the other is not. A second answer of the day says nothing of the memory.
        self.row(cat, 56, 3, 25, 4)
        self.row(dog, 56, 1, -600, 4)
        self.row(dog, 56, 3, 1, -600, kind=2)
        # Known by now, it is forgotten.
        self.row(cat, 31, 1, -600, 25)
        self.row(cat, 31, 3, 6, -600, kind=2)
        self.assertEqual(self.done(), {
            60: [3, 2, 17_000, 2, 0, 0, 0, 0, 0],
            56: [3, 2, 12_000, 0, 2, 1, 0, 0, 1],
            31: [2, 1, 8_000, 0, 0, 0, 1, 0, -1],
        })

    def test_which_buttons_how_long_and_at_what_time(self) -> None:
        cat = self.add('猫').cards()[0]
        noon = lambda days: (datetime.fromtimestamp(self.col.sched.day_cutoff) - timedelta(hours=12, days=days)).hour
        for ease in (1, 3, 3):
            self.row(cat, 60, ease, -60, 0, kind=0)
        self.row(cat, 60, 4, 4, 0, kind=0, ms=9000)
        self.row(cat, 56, 2, 25, 20)
        self.row(cat, 56, 1, -600, 21, ms=1000)
        self.row(cat, 56, 3, 10, -600, kind=2)
        # In a filtered deck it is still what it was, and a look at it is no answer.
        self.row(cat, 50, 3, 30, 10, kind=3)
        self.row(cat, 50, 1, -60, -60, kind=3)
        self.row(cat, 50, 1, 30, 30, kind=3, factor=0)
        self.assertEqual({day: rest[9:] for day, rest in self.history().items()}, {
            60: [[1, 0, 2, 1, *[0] * 12], [21_000, 0, 0, 0], [[noon(60), 4, 3]]],
            56: [[0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0], [0, 4000, 4000, 1000], [[noon(56), 3, 2]]],
            50: [[1, 0, 0, 0, *[0] * 6, 1, *[0] * 5], [4000, 0, 4000, 0], [[noon(50), 2, 1]]],
        })

    def test_what_is_not_an_answer_only_counts_for_what_is_known(self) -> None:
        cat = self.add('猫').cards()[0]
        self.row(cat, 9, 0, 30, 4, kind=4, factor=2500)  # "Set Due Date"
        self.row(cat, 8, 3, 30, 30, kind=3, factor=0)  # a look at it in a filtered deck
        self.row(cat, 7, 0, 0, 30, kind=4, factor=0)  # "Forget"
        nothing = [[0] * 16, [0] * 4, []]
        self.assertEqual(self.history(), {9: [*[0] * 8, 1, *nothing], 7: [*[0] * 8, -1, *nothing]})

    def test_the_word_of_two_cards_is_known_once(self) -> None:
        self.kind('Two', self.FIELDS, ['{{Expression}}', '{{Sentence}}'])
        for card in self.add('猫', '', '猫だ', kind='Two').cards():
            self.row(card, 3, 3, 30, 10)
        self.assertEqual(self.done(), {3: [2, 1, 8_000, 0, 2, 2, 0, 0, 1]})

    def test_the_answers_from_later_than_the_copy_are_nobodys(self) -> None:
        self.press(self.add('猫').cards()[0])
        self.assertEqual((history(self.col, self.deck, time.time() - 60), len(history(self.col, self.deck, time.time() + 60))), ([], 1))

    def test_the_days_are_those_of_the_reader(self) -> None:
        cat = self.add('猫').cards()[0]
        for at in ('2026-07-05 03:59', '2026-07-05 04:01'):
            self.col.db.execute('insert into revlog values (?, ?, -1, 3, 5, 4, 2500, 4000, 1)', round(datetime.fromisoformat(f'{at}+09:00').timestamp() * 1000), cat.id)
        self.col.set_config('rollover', 4)
        with unittest.mock.patch.dict(os.environ, TZ='Asia/Tokyo'):
            time.tzset()
            days = [day for day, *_ in history(self.col, self.deck, time.time() + DAY)]
        time.tzset()
        fifth = (datetime(2026, 7, 5) - datetime(1970, 1, 1)).days
        self.assertEqual(days, [fifth - 1, fifth])


class SendTheList(DeckCase):
    CARDS = [{'row': [number]} for number in range(1, 6)]

    def setUp(self) -> None:
        super().setUp()
        self.site = Site()
        size = unittest.mock.patch.object(listing, 'PIECE', 2)
        size.start()
        self.addCleanup(size.stop)

    def send(self, cards, days=(), sent=()) -> list[str]:
        self.site.asked.clear()
        return send_listing(self.room, self.site, {'deck': 7}, cards, days, sent)

    def pieces(self) -> list[tuple]:
        return [(body['after'], body['until'], [each['row'][0] for each in body['cards']], body['history']) for body in self.site.bodies('deck/list')]

    def test_the_pieces_leave_no_card_between_them(self) -> None:
        self.send(self.CARDS, [[1, 2]])
        self.assertEqual(self.pieces(), [(None, 2, [1, 2], None), (2, 4, [3, 4], None), (4, None, [5], [[1, 2]])])
        self.send([])
        self.assertEqual(self.pieces(), [(None, None, [], ())])

    def test_only_what_changed_goes_again(self) -> None:
        sent = self.send(self.CARDS)
        self.assertEqual((self.send(self.CARDS, sent=sent), self.pieces()), (sent, []))
        again = self.send(json.loads(json.dumps([*self.CARDS, {'row': [6]}])), sent=sent)
        self.assertEqual((self.pieces(), again[:2]), ([(4, None, [5, 6], ())], sent[:2]))
        self.send([*self.CARDS, {'row': [6]}], [[1, 2]], again)
        self.assertEqual(self.pieces(), [(4, None, [5, 6], [[1, 2]])])

    def test_it_stops_when_the_profile_closes(self) -> None:
        self.room.closed = True
        with self.assertRaises(Closed):
            self.send(self.CARDS)
        self.assertEqual(self.site.asked, [])
