from __future__ import annotations

import time
import uuid
from datetime import datetime, timedelta
from unittest import mock

from support import DAY, OFFLINE, DeckCase, Site
from nadeshiko import own
from nadeshiko.cards import look, studied, with_history
from nadeshiko.client import SiteError
from nadeshiko.journal import FOLDER, Journal
from nadeshiko.own import bring
from nadeshiko.waiting import Waiting

TYPE = {'id': 1797897600001, 'name': 'Nadeshiko', 'fields': ['Word', 'WordReading', 'Picture'], 'front': '{{Word}}', 'back': '{{Picture}}', 'css': '.card {}'}
OURS = {'decksQuery': 'tag:nadeshiko-srs', 'wordField': 'Word', 'readingField': 'WordReading'}


class Bring(DeckCase):
    def setUp(self) -> None:
        super().setUp()
        self.there: list[dict] = []
        self.site = Site(own=self.answers)
        (self.folder / 'backups').mkdir()
        self.waiting = Waiting(self.sent, Journal(self.folder / FOLDER), str(self.folder / 'backups'))
        self.results: list[dict] = []

    def answers(self, method: str, path: str, body: dict) -> object:
        if path.endswith('/claim'):
            given, self.there = self.there[:50], self.there[50:]
            return {'deck': 'Nadeshiko SRS', 'tag': 'nadeshiko-srs', 'type': TYPE, 'cards': given, 'wait': None}
        self.results += body['results']
        return None

    def bring(self, get=lambda url: b'picture') -> int:
        self.results = []
        return bring(self.room, self.site, get, self.waiting)[0]

    def ms(self, days: float) -> int:
        return round((time.time() - days * DAY) * 1000)

    def date(self, days: int) -> str:
        """That of the study day in so many days."""
        now = datetime.now() - timedelta(hours=self.col.get_config('rollover'))
        return str((now + timedelta(days=days)).date())

    def word(self, name: str, *log: tuple, answers: tuple = (), **note) -> dict:
        """`log`: days ago, ease, interval, last interval, kind."""
        rows = [[self.ms(ago), ease, days, before, 500 if ease else 0, 4000, kind] for ago, ease, days, before, kind in log]
        whole = {
            'fields': {'Word': name, 'WordReading': name, 'Picture': '<img src="abc.webp">'}, 'tags': ['nadeshiko'],
            'media': [{'name': 'abc.webp', 'url': 'https://files/abc.webp'}], 'suspended': False, 'type': 2, 'day': self.date(5),
            'dueAt': 0, 'interval': 12, 'reps': len(rows), 'lapses': 0, 'left': 0, 'log': rows,
        } | note
        number = sum(map(ord, name))
        return {'id': str(number), 'guid': f'nadeshiko:{number}:{name}', 'note': whole, 'answers': list(answers)}

    def given(self, ago: float, rating: int = 3, interval: int = 20) -> dict:
        return {'id': str(uuid.uuid4()), 'at': self.ms(ago), 'rating': rating, 'interval': interval, 'steps': interval < 0, 'ms': 4000}

    def card(self, name: str):
        return self.col.get_card(self.col.find_cards(f'Word:{name}')[0])

    def rows(self, name: str) -> list:
        return self.col.db.all('select id, ease, ivl, lastIvl, factor, time, type from revlog where cid = ? order by id', self.card(name).id)

    def test_a_word_comes_whole_with_its_history_and_its_date(self) -> None:
        cat = self.word('猫', (20, 3, -600, 0, 0), (19, 3, 7, -600, 0), (7, 3, 12, 7, 1))
        self.there = [cat]
        self.assertEqual(self.bring(), 1)
        note, card = self.card('猫').note(), self.card('猫')
        self.assertEqual((note.guid, note.tags, note['Picture']), (cat['guid'], ['nadeshiko', 'nadeshiko-srs'], '<img src="abc.webp">'))
        self.assertTrue(self.col.media.have('abc.webp'))
        self.assertEqual(self.col.decks.name(card.did), 'Nadeshiko SRS')
        self.assertEqual((card.type, card.queue, card.due - self.col.sched.today, card.ivl, card.reps), (2, 2, 5, 12, 3))
        self.assertEqual(self.rows('猫'), cat['note']['log'])
        self.assertGreater(card.memory_state.stability, 1)
        self.assertEqual(self.results, [{'id': cat['id']}])
        self.assertEqual(len([*(self.folder / 'backups').iterdir()]), 1)
        self.assertEqual(self.col.fix_integrity()[1], True)

    def test_new_ones_those_in_their_steps_and_paused_ones_too(self) -> None:
        soon, later = (time.time() + 300) * 1000, (self.col.sched.day_cutoff + 3600) * 1000
        self.there = [
            self.word('新', type=0, day=None, interval=0),
            self.word('一', (0, 3, -600, 0, 0), type=1, day=None, dueAt=round(soon), left=1, interval=0),
            self.word('二', (0, 1, -600, 9, 1), type=3, day=None, dueAt=round(later), left=1, interval=1, lapses=1),
            self.word('止', (9, 3, 12, 0, 1), suspended=True),
            self.word('遅', (40, 3, 12, 0, 1), day=self.date(-28)),
        ]
        self.assertEqual(self.bring(), 5)
        today = self.col.sched.today
        states = {name: (self.card(name).type, self.card(name).queue) for name in '新一二止遅'}
        self.assertEqual(states, {'新': (0, 0), '一': (1, 1), '二': (3, 3), '止': (2, -1), '遅': (2, 2)})
        self.assertEqual((self.card('一').due, self.card('二').due, self.card('遅').due), (int(soon // 1000), today + 1, today - 28))
        deck = self.col.decks.id_for_name('Nadeshiko SRS')
        self.col.decks.select(deck)
        self.assertEqual(self.col.sched.counts(), (1, 1, 1))

    def test_what_is_answered_on_the_site_afterwards_comes_too(self) -> None:
        cat = self.word('猫', (20, 3, 7, 0, 0), (7, 3, 12, 7, 1))
        self.there = [cat]
        self.bring()
        self.there = [cat | {'note': None, 'answers': [self.given(1)]}]
        self.assertEqual((self.bring(), len(self.rows('猫')), self.card('猫').ivl), (0, 3, 20))
        self.assertEqual(self.card('猫').due, self.col.sched.today + 19)
        self.assertEqual(self.results, [{'id': cat['id']}])

    def test_all_that_comes_twice_is_once(self) -> None:
        answers = [self.given(20, interval=7), self.given(7, interval=12)]
        cat = self.word('猫', answers=answers)
        cat['note']['log'] = [[one['at'], 3, one['interval'], 0, 500, 4000, 0] for one in answers]
        self.there = [cat]
        self.bring()
        before = self.everything()
        self.there = [cat, cat | {'note': None}]
        self.assertEqual((self.bring(), self.everything()), (0, before))
        self.assertEqual(self.results, [{'id': cat['id']}] * 2)

    def test_one_that_came_in_a_file_stays_where_it_is_and_gets_what_it_lacks(self) -> None:
        old = self.add('猫')
        old.guid = self.word('猫')['guid']
        self.col.update_note(old)
        self.study(old, 7)
        self.there = [self.word('猫', (30, 3, 7, 0, 0), (1, 3, 20, 7, 1), answers=[self.given(1)])]
        self.assertEqual(self.bring(), 0)
        self.assertEqual(self.col.note_count(), 1)
        self.assertEqual(self.col.db.scalar('select count() from revlog'), 2)
        self.assertEqual(self.col.get_note(old.id).tags, ['nadeshiko-srs'])

    def test_one_that_the_reader_deleted_is_told(self) -> None:
        self.there = [self.word('猫') | {'note': None, 'answers': [self.given(1)]}]
        self.bring()
        self.assertEqual((self.results[0]['gone'], self.col.note_count()), (True, 0))

    def test_a_file_that_is_no_more_stays_out_and_one_that_fails_waits(self) -> None:
        def get(url: str) -> bytes:
            raise SiteError(404 if 'abc' in url else 500, 'no')

        dog = self.word('犬', media=[{'name': 'dog.webp', 'url': 'https://files/dog.webp'}])
        self.there = [self.word('猫'), dog]
        with self.assertRaises(SiteError):
            self.bring(get)
        self.assertEqual((self.col.note_count(), len(self.results)), (1, 1))
        self.there = [dog]
        with self.assertRaises(SiteError):
            self.bring(lambda url: (_ for _ in ()).throw(OFFLINE))
        self.assertEqual(self.col.note_count(), 1)

    def test_their_own_design_stays(self) -> None:
        self.there = [self.word('猫')]
        self.bring()
        kind = self.col.models.by_name('Nadeshiko')
        kind['css'] = 'mine'
        self.col.models.update_dict(kind)
        self.there = [self.word('犬')]
        self.bring()
        names = [kind.name for kind in self.col.models.all_names_and_ids()]
        self.assertEqual((self.card('犬').note_type()['css'], len(names)), ('mine', len({*names})))

    def test_the_site_hears_them_back_with_their_number(self) -> None:
        cat = self.word('猫', (20, 3, 7, 0, 0))
        self.there = [cat]
        self.bring()
        notes = look(self.col, OURS['decksQuery'])
        cards = with_history(self.col, studied(self.col, OURS, [card for seen in notes.values() for card in seen.cards]))
        self.assertEqual([(card['wordId'], card['reading'], card['log']) for card in cards], [(int(cat['id']), '猫', cat['note']['log'])])

    def test_many_go_by_rounds_and_never_while_the_reader_reviews(self) -> None:
        self.there = [self.word(chr(0x4E00 + n)) for n in range(120)]
        self.assertEqual((self.bring(), self.col.note_count()), (120, 120))
        self.there = [self.word('猫')]
        with mock.patch.object(own, 'SITTING', -1):
            self.assertEqual(bring(self.room, self.site, lambda url: b'', self.waiting), (0, 5))
        self.room.reviewing = True
        self.assertEqual((self.bring(), self.col.note_count()), (0, 120))
