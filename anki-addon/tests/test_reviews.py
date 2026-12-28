from __future__ import annotations

import unittest.mock

from support import OFFLINE, Case, Site
from nadeshiko import reviews
from nadeshiko.cards import look
from nadeshiko.names import send_names

MINING = {'decksQuery': 'deck:Mining', 'wordField': 'Expression', 'readingField': None}
ALL = {'decksQuery': 'deck:*', 'wordField': 'Expression', 'readingField': None}


class SendReviews(Case):
    def setUp(self) -> None:
        super().setUp()
        self.site = Site()
        self.notes = [self.add(f'語{n}') for n in range(6)]
        for note in self.notes[:4]:
            self.study(note)

    def send(self, *queries: dict, imported: str | None = None) -> list[tuple[str, int]]:
        """The words that went, with how many answers."""
        self.site.asked.clear()
        reviews.send_reviews(self.room, self.site, self.sent, list(queries or (MINING,)), imported, lambda search: look(self.col, search))
        return [(card['word'], len(card['log'])) for body in self.site.bodies('reviews') for card in body['cards']]

    def answer(self, number: int) -> None:
        self.touch('cards', self.study(self.notes[number]).id)

    def test_each_card_goes_whole_when_it_changes(self) -> None:
        self.assertEqual(self.send(), [('語0', 1), ('語1', 1), ('語2', 1), ('語3', 1)])
        self.assertEqual(self.send(), [])
        self.answer(1), self.answer(5)
        self.assertEqual(self.send(), [('語1', 2), ('語5', 1)])

    def test_what_arrived_before_a_failure_does_not_go_again(self) -> None:
        with unittest.mock.patch.object(reviews, 'CARDS', 2):
            pieces = iter([None, OFFLINE])
            self.site.answers['reviews'] = lambda *_: next(pieces)
            with self.assertRaises(type(OFFLINE)):
                self.send()
            self.site.answers['reviews'] = None
            self.assertEqual(self.send(), [('語2', 1), ('語3', 1)])

    def test_a_card_in_two_places_goes_with_the_first(self) -> None:
        other = self.add('外', deck=self.col.decks.id('Other'))
        self.study(other)
        self.assertEqual([word for word, _ in self.send(MINING, ALL)], ['語0', '語1', '語2', '語3', '外'])
        self.answer(0)
        self.assertEqual(self.send(MINING, ALL), [('語0', 2)])

    def test_all_goes_again_after_a_history_from_somewhere_else(self) -> None:
        self.send()
        self.assertEqual(len(self.send(imported='12')), 4)
        self.assertEqual(self.send(imported='12'), [])

    def test_long_histories_go_in_more_requests(self) -> None:
        with unittest.mock.patch.object(reviews, 'LARGEST', 200):
            self.assertEqual(len(self.send()), 4)
        self.assertGreater(len(self.site.asked), 1)


class SendHistory(Case):
    def setUp(self) -> None:
        super().setUp()
        self.notes = [self.add(f'語{n}') for n in range(6)]
        for note in self.notes[:5]:
            self.study(note)
        self.site = Site(imports=lambda method, path, body: {'import': {'id': '31'}} if path.endswith('/imports') else None)
        self.told: list[float] = []

    def send(self) -> None:
        reviews.send_history(self.room, self.site, self.sent, MINING, look(self.col, 'deck:Mining'), self.told.append)

    def test_goes_apart_until_the_reader_says_yes(self) -> None:
        with unittest.mock.patch.object(reviews, 'CARDS', 2):
            self.send()
        [start] = self.site.bodies('imports')
        self.assertEqual((start['cards'], start['dayStartHour']), (5, 4))
        self.assertIn('/', start['timeZone'] + '/')
        pieces = self.site.bodies('imports/31/cards')
        self.assertEqual([(piece['from'], len(piece['cards'])) for piece in pieces], [(0, 2), (2, 2), (4, 1)])
        self.assertEqual(self.site.asked[-1][1], '/v1/addon/imports/31/check')
        self.assertEqual(self.told, [0.4, 0.8, 1.0])

        # Nothing of it goes again as answers of every day once the reader has brought it in; what came later does.
        self.site.asked.clear()
        self.touch('cards', self.study(self.notes[1]).id)
        see = lambda search: look(self.col, search)
        reviews.send_reviews(self.room, self.site, self.sent, [MINING], '31', see)
        self.assertEqual([card['word'] for body in self.site.bodies('reviews') for card in body['cards']], ['語1'])

    def test_says_so_when_nothing_was_studied(self) -> None:
        for note in self.notes:
            self.col.remove_notes([note.id])
        self.add('新')
        self.send()
        self.assertEqual(self.site.bodies('imports')[0]['cards'], 0)
        self.assertEqual([path for _, path, _ in self.site.asked], ['/v1/addon/imports', '/v1/addon/imports/31/check'])

    def test_of_too_many_go_those_with_most_answers(self) -> None:
        self.study(self.notes[3])
        with unittest.mock.patch.object(reviews, 'MOST', 2):
            self.send()
        cards = self.site.bodies('imports/31/cards')[0]['cards']
        self.assertEqual([(card['word'], len(card['log'])) for card in cards], [('語3', 2), ('語0', 1)])


class SendNames(Case):
    def test_only_when_they_change(self) -> None:
        self.add('猫')
        site, about = Site(), {'anki': '26.11', 'addon': '1.0.0', 'system': 'Linux'}
        send_names(self.room, site, self.sent, about), send_names(self.room, site, self.sent, about)
        self.col.decks.id('New')
        send_names(self.room, site, self.sent, about)
        self.assertEqual(['New' in body['decks'] for body in site.bodies('collection')], [False, True])
        self.assertEqual(site.bodies('collection')[0]['about'], about)
