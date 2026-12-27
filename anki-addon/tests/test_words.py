from __future__ import annotations

import time

from support import OFFLINE, Case, Site
from nadeshiko.cards import look
from nadeshiko.texts import Told
from nadeshiko.words import send_words

QUERY = {'decksQuery': 'deck:Mining', 'wordField': 'Expression', 'readingField': None, 'matureIntervalDays': 21}


class SendWords(Case):
    def setUp(self) -> None:
        super().setUp()
        self.site = Site(words={'importId': 7, 'status': 'applied'})
        self.notes = [self.add(f'語{n}') for n in range(5)]

    def send(self, query: dict = QUERY) -> tuple[list[str], bool] | None:
        """The words that went, and whether they were all there is."""
        self.site.asked.clear()
        send_words(self.room, self.site, self.sent, query, look(self.col, query['decksQuery']))
        bodies = self.site.bodies('words')
        words = [item['rawWord'] for body in bodies for item in body['items']]
        return (words, bodies[0]['replace']) if bodies else None

    def later(self, days: float) -> None:
        words = self.sent.get('words')
        self.sent.set(words=words | {'at': int(time.time() - days * 24 * 3600)})

    def test_all_the_first_time_and_then_what_changed(self) -> None:
        self.assertEqual(self.send(), (['語0', '語1', '語2', '語3', '語4'], True))
        self.assertIsNone(self.send())
        self.study(self.notes[2]), self.touch('cards', self.notes[2].cards()[0].id)
        self.add('新')
        self.assertEqual(self.send(), (['語2', '新'], False))
        self.assertIsNone(self.send())

    def test_all_again_once_a_week_and_with_other_settings(self) -> None:
        self.send()
        self.later(6.9)
        self.assertIsNone(self.send())
        self.later(7.1)
        self.assertTrue(self.send()[1])
        self.later(-300)  # the clock of the computer was wrong that day
        self.assertTrue(self.send()[1])
        self.assertTrue(self.send(QUERY | {'matureIntervalDays': 30})[1])
        self.assertIsNone(self.send(QUERY | {'matureIntervalDays': 30}))

    def test_a_deleted_word_goes_in_a_day(self) -> None:
        self.send()
        self.col.remove_notes([self.notes[0].id])
        self.assertIsNone(self.send())
        self.study(self.notes[1]), self.touch('cards', self.notes[1].cards()[0].id)
        self.assertEqual(self.send(), (['語1'], False))
        self.later(1.1)
        self.assertEqual(self.send(), (['語1', '語2', '語3', '語4'], True))

    def test_what_did_not_arrive_goes_again(self) -> None:
        self.send()
        self.add('新')
        self.site.answers['words'] = OFFLINE
        with self.assertRaises(type(OFFLINE)):
            self.send()
        self.site.answers['words'] = lambda method, path, body: {'importId': 7, 'status': 'failed'}
        with self.assertRaises(type(OFFLINE)):
            self.send()
        self.site.answers['words'] = {'importId': 7, 'status': 'applied'}
        self.assertEqual(self.send(), (['新'], False))

    def test_an_empty_deck_changes_nothing_on_the_site(self) -> None:
        self.send()
        self.col.decks.rename(self.col.decks.get(self.deck), 'Renamed')
        with self.assertRaises(Told) as told:
            self.send()
        self.assertEqual((told.exception.reason, self.site.asked), ('no_cards', []))

    def test_many_go_in_pieces_and_it_waits_for_the_site(self) -> None:
        kind, now = self.notes[0].mid, 1_700_000_000
        self.col.db.executemany(
            "insert into notes values (?, ?, ?, ?, 0, '', ?, '', 0, 0, '')",
            [(n, f'g{n}', kind, now, f'多{n}\x1f\x1f\x1f') for n in range(1, 4001)],
        )
        self.col.db.executemany(
            "insert into cards values (?, ?, ?, 0, ?, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, '')",
            [(n, n, self.deck, now) for n in range(1, 4001)],
        )
        states = iter(['processing', 'applied'])
        self.site.answers['words'] = lambda method, path, body: {
            'importId': 7, 'status': next(states) if method == 'GET' else 'reading',
        }
        self.assertEqual(len(self.send()[0]), 4005)
        shape = [(b['chunkIndex'], b['chunkTotal'], len(b['items']), b.get('totalItems'), b.get('importId')) for b in self.site.bodies('words')]
        self.assertEqual(shape, [(0, 3, 2000, 4005, None), (1, 3, 2000, None, 7), (2, 3, 5, None, 7)])
        self.assertEqual([method for method, *_ in self.site.asked], ['POST'] * 3 + ['GET'] * 2)
