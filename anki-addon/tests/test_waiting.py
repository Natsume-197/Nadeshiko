from __future__ import annotations

import time
import unittest.mock
import uuid

from support import OFFLINE, DeckCase, Site
from nadeshiko import waiting
from nadeshiko.answers import answer_of, write
from nadeshiko.journal import FOLDER, Journal
from nadeshiko.texts import Told
from nadeshiko.waiting import HELD, Waiting


class Take(DeckCase):
    def setUp(self) -> None:
        super().setUp()
        self.cards = [self.study(self.add(word), 5, due=self.col.sched.today) for word in ('<b>猫</b>', '犬', '鳥')]
        self.there: list[dict] = []
        self.site = Site(deck=self.answers)
        self.wait: float | None = None
        self.open()

    def open(self) -> None:
        self.journal = Journal(self.folder / FOLDER)
        self.waiting = Waiting(self.sent, self.journal, str(self.folder / 'backups'))
        (self.folder / 'backups').mkdir(exist_ok=True)

    def answers(self, method: str, path: str, body: dict) -> object:
        if path.endswith('/claim'):
            if self.wait and not body['all']:
                return {'answers': [], 'wait': self.wait}
            return {'answers': self.there[: waiting.MOST], 'wait': None}
        done = {each['id'] for each in body['results']}
        self.there = [each for each in self.there if each['id'] not in done]
        return None

    def give(self, card, rating: int = 3, minutes: int = 30) -> str:
        """An answer on the site."""
        name, at = str(uuid.uuid4()), round((time.time() - minutes * 60) * 1000) + len(self.there)
        card = getattr(card, 'id', card)
        self.there.append({'id': name, 'card': card, 'at': at, 'rating': rating, 'interval': 12, 'steps': False, 'ms': 4000})
        return name

    def take(self, up_to_date: bool = True, now: bool = False, on_hold: bool = False) -> dict[str, dict]:
        """What the site is told of each one."""
        self.site.asked.clear()
        deck = {'id': 7, 'name': 'Mining', 'ankiId': self.deck, 'status': 'ready', 'answers': len(self.there)}
        other = {'id': 8, 'name': 'Core', 'ankiId': 1, 'status': 'ready', 'answers': 0}
        self.came = self.waiting.take(self.room, self.site, [other, deck], up_to_date, now, on_hold)
        return {each['id']: each for body in self.site.bodies('deck/answers/done') for each in body['results']}

    def written(self) -> int:
        return self.col.db.scalar('select count() from revlog') - len(self.cards)

    def backups(self) -> int:
        return len([*(self.folder / 'backups').iterdir()])

    def test_they_go_in_and_the_site_hears_their_rows(self) -> None:
        names = [self.give(card) for card in self.cards]
        told = self.take()
        self.assertEqual({*told}, {*names})
        rows = self.col.db.list('select id from revlog where id in (%s)' % ','.join(str(each['row']) for each in told.values()))
        self.assertEqual((len(rows), self.col.get_card(self.cards[0].id).ivl), (3, 12))
        self.assertEqual((self.came, self.waiting.count, self.waiting.why, self.backups()), ((3, None), 0, '', 1))
        self.assertEqual((self.take(), self.came), ({}, (0, None)))
        self.assertEqual(self.site.asked, [])
        self.give(self.cards[0], minutes=5)
        self.take()
        self.assertEqual((self.written(), self.backups()), (4, 1))  # one a day

    def test_while_the_reader_goes_on_they_wait(self) -> None:
        self.give(self.cards[0])
        self.wait = 12
        self.assertEqual((self.take(), self.came, self.waiting.why, self.waiting.count), ({}, (0, 12), 'answers_soon', 1))
        self.assertEqual((len(self.take(now=True)), self.came, self.waiting.why), (1, (1, None), ''))

    def test_a_deck_chosen_again_says_first_which_one_it_is(self) -> None:
        self.give(self.cards[0])
        deck = {'id': 7, 'name': 'Mining', 'ankiId': None, 'status': 'asked', 'answers': 1}
        self.assertEqual(self.waiting.take(self.room, self.site, [deck], True, True), (0, None))
        self.assertEqual((self.site.asked, self.written()), ([], 0))

    def test_they_wait_until_anki_has_synced(self) -> None:
        self.give(self.cards[0])
        self.assertEqual((self.take(up_to_date=False), self.site.asked, self.waiting.why), ({}, [], 'answers_sync'))
        self.assertEqual(len(self.take()), 1)
        self.assertEqual(self.waiting.why, '')

    def test_none_while_the_site_gives_them_to_nobody(self) -> None:
        self.give(self.cards[0])
        for up_to_date in (True, False):  # and to sync first would not help
            self.assertEqual((self.take(up_to_date, now=True, on_hold=True), self.came, self.site.asked), ({}, (0, None), []))
            self.assertEqual((self.waiting.count, self.waiting.why, self.written()), (1, '', 0))
        self.assertEqual((len(self.take()), self.written()), (1, 1))

    def test_nothing_while_a_card_is_on_screen(self) -> None:
        self.give(self.cards[0])
        self.room.reviewing = True
        self.assertEqual((self.take(), self.site.asked, self.written()), ({}, [], 0))

    def test_an_answer_that_waited_too_long_is_asked_for_again(self) -> None:
        self.give(self.cards[0])
        real = self.room.change

        def slow(op):
            with unittest.mock.patch('time.time', return_value=time.time() + HELD + 5):
                return real(op)

        with unittest.mock.patch.object(self.room, 'change', slow, create=True):
            self.assertEqual((self.take(), self.written()), ({}, 0))
        self.assertEqual((len(self.take()), self.written()), (1, 1))

    def test_each_one_goes_in_once(self) -> None:
        name = self.give(self.cards[0])
        self.site.answers['deck'] = lambda method, path, body: self.answers(method, path, body) if 'claim' in path else OFFLINE
        with self.assertRaises(type(OFFLINE)):
            self.take()
        self.site.answers['deck'] = self.answers
        self.open()  # Anki has closed meanwhile
        [row] = self.col.db.list('select id from revlog order by id desc limit 1')
        self.assertEqual(self.take(), {name: {'id': name, 'row': row}})
        self.assertEqual((self.written(), self.came), (1, (0, None)))

    def test_one_that_another_computer_has_written(self) -> None:
        name, answer = self.give(self.cards[0]), answer_of(self.there[0])
        write(self.col, [answer], 'Answers')  # it came with the sync, and nothing here knows of it
        self.assertEqual((self.take(), self.written()), ({name: {'id': name, 'row': answer.row}}, 1))

    def test_one_that_the_reader_took_back_does_not_come_again(self) -> None:
        name = self.give(self.cards[0])
        there = [*self.there]
        self.take()
        [sync] = self.journal.syncs()
        self.journal.take_back(self.col, sync)
        self.there = there
        self.assertEqual((self.take(), self.written()), ({name: {'id': name, 'row': sync.answers[0].row}}, 0))

    def test_a_card_that_is_gone(self) -> None:
        gone, good = self.give(self.cards[0]), self.give(self.cards[1])
        self.col.remove_notes([self.cards[0].nid])
        told = self.take()
        self.assertEqual((told[gone], 'row' in told[good], self.written()), ({'id': gone, 'refused': 'gone'}, True, 1))

    def test_a_clock_that_is_wrong_changes_nothing(self) -> None:
        self.give(self.cards[0], minutes=-60)
        with self.assertRaises(Told):
            self.take()
        self.assertEqual((self.written(), self.backups(), self.journal.syncs()), (0, 0, []))

    def test_without_a_backup_nothing_is_written(self) -> None:
        self.give(self.cards[0])
        with unittest.mock.patch.object(type(self.col), 'create_backup', side_effect=OSError('the disk is full')), self.assertRaises(Told):
            self.take()
        self.assertEqual((self.written(), self.journal.syncs()), (0, []))
        self.assertEqual(len(self.take()), 1)

    def test_many_go_in_several_turns(self) -> None:
        with unittest.mock.patch.object(waiting, 'MOST', 2):
            for card in self.cards:
                self.give(card)
            self.assertEqual((len(self.take()), self.came, self.written(), len(self.journal.syncs())), (3, (3, None), 3, 2))
