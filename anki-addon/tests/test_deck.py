from __future__ import annotations

import json
import os
import time
import unittest.mock

from support import DAY, DeckCase, Site
from anki.errors import AnkiException
from nadeshiko import deck
from nadeshiko.client import SiteError
from nadeshiko.days import DAYS
from nadeshiko.deck import FOLDER, Decks

STYLE = '.card { font-family: x; src: url("_font.woff2") }'


def from_now(seconds: float, now=time.time):
    """So many seconds from now, with a clock that goes on."""
    return unittest.mock.patch('time.time', lambda: now() + seconds)


class SendDeck(DeckCase):
    def setUp(self) -> None:
        super().setUp()
        kind = self.col.models.by_name('Mine')
        kind['tmpls'][0]['afmt'], kind['css'] = '{{Expression}}{{Sentence}}{{Picture}}', STYLE
        self.col.models.update_dict(kind)
        for name in ('_font.woff2', 'cat.webp', 'later.webp'):
            self.col.media.write_data(name, name.encode())
        self.notes = [self.add('猫', '', '', '<img src="cat.webp">'), self.add('犬'), self.add('鳥', '', '', '<img src="later.webp">')]
        for note, days in zip(self.notes, (0, 1, 3)):
            card = self.study(note, 5, due=self.col.sched.today + days)
            self.col.db.execute('update cards set data = ? where id = ?', json.dumps({'s': 5.0, 'd': 5.0, 'lrt': int(time.time()) - DAY}), card.id)
        self.has: dict[str, set] = {'cards': set(), 'styles': set(), 'files': set(), 'parts': set()}
        self.site, self.words = Site(deck=self.answers), None
        self.asks = {'id': 7, 'name': 'Mining', 'ankiId': None, 'status': 'asked', 'answers': 0, 'turnOnFsrs': False}
        self.open()

    def open(self) -> None:
        """As when Anki opens."""
        self.decks = Decks(self.sent, self.folder)
        self.sender = self.decks.of(self.asks['id'])

    def answers(self, method: str, path: str, body: object) -> object:
        """A site that keeps what it is sent."""
        if path.endswith('/plan'):
            return {
                'cards': [card for card, mark in body['cards'] if (card, mark) not in self.has['cards']],
                'styles': [style for style in body['styles'] if style not in self.has['styles']],
                'files': [name for name, *_ in body['files'] if name not in self.has['files']],
            }
        if path.endswith('/cards'):
            self.has['cards'] |= {(card['id'], card['hash']) for card in body['cards']}
            self.has['styles'] |= {style['hash'] for style in body['styles']}
        if path.endswith('/files'):
            self.has['files'] |= {name for name, *_ in json.loads(body.split(b'\n')[0])['files']}
        if path.endswith('/log') and method == 'POST':
            return {'parts': [part for part, mark, _ in body['parts'] if (part, mark) not in self.has['parts']]}
        if path.endswith('/log'):
            self.has['parts'].add((body['part'], body['mark']))
        return None

    def send(self, up_to_date: bool = True, on_hold: bool = False, others: tuple = (), hurry: bool = False, **asks: object) -> list[str]:
        """What it asked for, by its route. The history goes in each delivery, after the list, and has a test of its own."""
        self.site.asked.clear()
        self.asks |= asks
        self.sender = self.decks.of(self.asks['id'])
        self.left = self.sender.send(self.room, self.site, self.asks, self.words, up_to_date, on_hold, others, hurry)
        self.assertFalse((self.folder / FOLDER).exists())
        self.assertIsNone(self.sender.share)
        return [path.removeprefix('/v1/addon/') for _, path, _ in self.site.asked if not path.endswith('/log')]

    def test_the_first_time_all_goes_and_then_what_changes(self) -> None:
        self.assertEqual(self.send(), ['deck/plan', 'deck/cards', 'deck/files', 'deck', 'deck/list', 'deck/files'])
        [cards], [said] = self.site.bodies('deck/cards'), self.site.bodies('deck')
        ids = [note.cards()[0].id for note in self.notes]
        self.assertEqual((sorted(card['id'] for card in cards['cards']), [style['css'] for style in cards['styles']]), (ids, [STYLE]))
        self.assertEqual((said['deck'], said['ankiId'], said['days'][0]['cards'], len(said['cards'])), (7, self.deck, ids[:1], 3))
        # What today needs goes before the snapshot, and the rest after it.
        files = [[name for name, *_ in json.loads(body.split(b'\n')[0])['files']] for body in self.site.bodies('deck/files')]
        self.assertEqual([sorted(files[0]), files[1]], [['_font.woff2', 'cat.webp'], ['later.webp']])
        self.assertEqual((self.left, self.sender.status), (False, 'ready'))

        self.assertEqual(self.send(status='ready'), [])
        note = self.notes[1]
        note['Sentence'] = 'new'
        self.col.update_note(note)
        self.touch('notes', note.id, 5)
        self.assertEqual(self.send(), ['deck/plan', 'deck/cards', 'deck'])  # its word is the same
        self.assertEqual([card['id'] for body in self.site.bodies('deck/cards') for card in body['cards']], ids[1:2])
        self.open()
        self.assertEqual(self.send(), [])

    def test_an_answer_only_sends_the_dates(self) -> None:
        self.send(), self.send(status='ready')
        self.press(self.notes[0].cards()[0])
        self.touch('cards', self.notes[0].cards()[0].id, 5)
        self.assertEqual(self.send(), ['deck/plan', 'deck', 'deck/list'])

    def test_the_history_goes_after_the_list_and_only_what_is_new(self) -> None:
        self.send(hurry=True)
        asked = [path.removeprefix('/v1/addon/') for _, path, _ in self.site.asked]
        self.assertEqual(asked[asked.index('deck/list'):], ['deck/list', *['deck/log'] * (1 + len(self.has['parts']))])
        before = {*self.has['parts']}
        self.press(self.notes[0].cards()[0])
        self.touch('cards', self.notes[0].cards()[0].id, 5)
        self.send(status='ready')
        [now] = [body for method, path, body in self.site.asked if path.endswith('/log') and method == 'PUT']
        self.assertEqual((now['deck'], now['answers'][-1][1:3]), (7, [self.notes[0].cards()[0].id, 3]))
        self.assertEqual(len(self.has['parts'] - before), 1)

    def test_the_list_has_every_card_and_goes_whole_once_a_day(self) -> None:
        late = self.study(self.add('鹿'), 5, due=self.col.sched.today + 40)
        self.send()
        [[cards, piece]] = [[body['cards'], body] for body in self.site.bodies('deck/list')]
        self.assertEqual([each['row'][0] for each in cards], [each.cards()[0].id for each in self.notes] + [late.id])
        self.assertEqual((piece['deck'], piece['after'], piece['until'], piece['today']), (7, None, None, self.col.sched.today))
        self.assertEqual(sum(answers for _, answers, *_ in piece['history']), 4)  # and none of those the copy gives
        self.assertEqual(self.send(status='ready'), [])
        self.words = {'decksQuery': 'deck:*', 'wordField': 'Sentence', 'readingField': None}
        self.notes[0]['Sentence'] = '猫だ'
        self.col.update_note(self.notes[0])
        self.assertEqual(self.send()[-1], 'deck/list')
        self.assertEqual([each['word'] for each in self.site.bodies('deck/list')[0]['cards']], ['猫だ', '犬', '鳥', '鹿'])
        self.sender._tell(**self.sender.told | {'day': 1})
        self.assertEqual(self.send(), ['deck/plan', 'deck', 'deck/list'])

    def test_it_goes_again_when_the_site_asks_or_the_day_changes(self) -> None:
        self.send()
        self.assertEqual(self.send(status='asked'), ['deck/plan', 'deck', 'deck/list'])
        self.asks['status'] = 'ready'
        self.sender._tell(**self.sender.told | {'day': 1})
        self.assertEqual(self.send(up_to_date=False), [])
        self.assertEqual(self.send(), ['deck/plan', 'deck', 'deck/list'])

    def test_without_the_answers_that_wait_there_the_days_it_sent_are_better(self) -> None:
        self.send()
        self.asks['status'], sent = 'ready', self.sender.told

        def later(days: int, **how: object) -> bool:
            self.sender._tell(**sent | {'day': sent['day'] - days})
            return bool(self.send(**how))

        self.assertEqual([later(days, on_hold=True, answers=2) for days in (1, DAYS - 1, DAYS)], [False, False, True])
        self.assertTrue(later(1, on_hold=True, answers=0))  # Anki has them all
        self.assertTrue(later(1, answers=2))  # and here it is about to
        # What the reader does in Anki goes all the same.
        self.touch('cards', self.notes[0].cards()[0].id, 5)
        self.assertIn('deck', self.send(on_hold=True, answers=2))

    def test_not_while_it_is_paused_or_a_card_is_on_screen(self) -> None:
        self.assertEqual(self.send(status='paused'), [])
        self.room.reviewing = True
        self.assertEqual(self.send(status='asked'), [])

    def test_the_site_hears_once_why_it_cannot_have_it(self) -> None:
        why = lambda **asks: [body.get('blocked') for body in (self.send(**asks) and self.site.bodies('deck'))]
        self.assertEqual((why(name='Gone'), why(status='ready')), (['missing'], []))
        self.assertEqual(self.sender.status, 'blocked')  # here, whatever another Anki has sent
        self.col.decks.new_filtered('Cram')
        self.assertEqual(why(name='Cram'), ['filtered'])
        with unittest.mock.patch.object(deck, 'MOST_CARDS', 2):
            self.assertEqual(why(name='Mining'), ['big'])
        self.col.set_config('fsrs', False)
        self.assertEqual((why(), why(id=8)), (['fsrs'], ['fsrs']))
        self.col.set_config('fsrs', True)
        self.assertEqual(self.send(status='blocked')[-1], 'deck/files')
        self.assertEqual(self.sender.status, 'ready')

    def test_fsrs_is_turned_on_for_the_reader_who_has_just_said_yes(self) -> None:
        cards = lambda: self.col.db.all('select id, did, type, queue, due, ivl, factor, reps, lapses, left from cards order by id')
        memory = lambda: sum('"s":' in data for data in self.col.db.list('select data from cards'))
        other = self.study(self.add('鹿', deck=self.col.decks.id('Other')), 5, due=self.col.sched.today + 9)
        preset = self.col.decks.config_dict_for_deck_id(self.deck)
        preset['desiredRetention'], preset['new']['perDay'] = 0.85, 12
        self.col.decks.update_config(preset)
        self.col.set_config('newCardsIgnoreReviewLimit', True)
        self.col.set_config('fsrs', False)
        self.col.db.execute("update cards set data = '{}'")
        before = cards()
        for blocked in ('Gone', 'Cram'):
            self.col.decks.new_filtered('Cram')
            self.send(name=blocked, turnOnFsrs=True)
            self.assertFalse(self.col.get_config('fsrs'), blocked)

        self.assertEqual(self.send(name='Mining', id=8)[-1], 'deck/files')
        self.assertEqual((self.sender.status, self.col.get_config('fsrs'), cards(), memory()), ('ready', True, before, 4))
        self.assertGreater(json.loads(self.col.db.scalar('select data from cards where id = ?', other.id))['s'], 0)
        preset = self.col.decks.config_dict_for_deck_id(self.deck)
        self.assertEqual((round(preset['desiredRetention'], 2), preset['new']['perDay']), (0.85, 12))
        self.assertTrue(self.col.get_config('newCardsIgnoreReviewLimit'))
        self.col.undo()
        self.assertEqual((self.col.get_config('fsrs'), cards(), memory()), (False, before, 0))

        with unittest.mock.patch.object(type(self.col.decks), 'update_deck_configs', side_effect=AnkiException('no')):
            self.assertEqual(self.send(status='asked'), ['deck'])
        self.assertEqual((self.site.bodies('deck'), self.sender.status), ([{'deck': 8, 'blocked': 'fsrs'}], 'blocked'))

    def test_what_only_another_anki_cannot_have(self) -> None:
        self.send()
        self.assertEqual(self.send(status='ready'), [])
        self.assertEqual(self.send(status='blocked'), ['deck/plan', 'deck', 'deck/list'])
        self.assertEqual(self.sender.status, 'ready')

    def test_chosen_again_without_setting_it_right(self) -> None:
        self.col.set_config('fsrs', False)
        self.assertEqual((self.send(), self.send(status='blocked'), self.send(status='asked')), (['deck'], [], ['deck']))

    def test_another_time_zone_moves_the_days(self) -> None:
        self.send()
        with unittest.mock.patch.dict(os.environ, TZ='Asia/Tokyo'):
            time.tzset()
            again = self.send(status='ready')
        time.tzset()
        self.assertEqual(again[0], 'deck/plan')

    def test_a_card_of_another_deck_never_goes(self) -> None:
        other = self.add('secret', deck=self.col.decks.id('Private')).cards()[0].id

        def curious(method: str, path: str, body: object) -> object:
            answer = self.answers(method, path, body)
            return answer | {'cards': [other, *answer['cards']], 'files': ['../x', *answer['files']]} if path.endswith('/plan') else answer

        self.site.answers['deck'] = curious
        self.send()
        self.assertEqual({card for card, _ in self.has['cards']}, {note.cards()[0].id for note in self.notes})

    def test_two_openings_of_a_profile_do_not_share_their_copy(self) -> None:
        old = self.sender
        old._copy.make(self.col)
        self.open()
        self.sender._copy.make(self.col)
        old._copy.delete()
        self.sender._copy.open().close()
        self.sender._copy.delete()
        self.assertFalse((self.folder / FOLDER).exists())

    def test_the_deck_is_the_same_with_another_name(self) -> None:
        self.send()
        self.col.decks.rename(self.col.decks.get(self.deck), 'Japanese')
        self.send(ankiId=self.deck, status='ready')
        self.assertEqual([body['name'] for body in self.site.bodies('deck')], ['Japanese'])

    def test_each_deck_goes_by_itself(self) -> None:
        core = self.col.decks.id('Core')
        self.study(self.add('本', deck=core), 5, due=self.col.sched.today)
        self.send(status='ready')
        self.assertIn('deck', self.send(id=8, name='Core', ankiId=None))
        self.assertEqual([len(body['cards']) for body in self.site.bodies('deck')], [1])
        # What the site has of one says nothing of the other, also after Anki has been closed.
        self.open()
        self.assertEqual((self.send(), self.send(id=7, name='Mining')), ([], []))
        self.decks.keep([8])
        self.assertEqual([*self.sent.get('decks')], ['8'])
        self.assertIn('deck', self.send())

    def test_one_that_is_inside_another_does_not_go_twice(self) -> None:
        inside = self.col.decks.id('Mining::Verbs')
        self.study(self.add('食べる', deck=inside), 5, due=self.col.sched.today)
        why = lambda **asks: [body.get('blocked') for body in (self.send(**asks) and self.site.bodies('deck'))]
        self.assertEqual(why(id=8, name='Mining::Verbs', others=(self.deck,)), ['inside'])
        self.assertEqual(self.sender.status, 'blocked')
        # Nor the same one by its new name, before the site knows it.
        self.assertEqual(why(id=9, name='Mining', others=(self.deck,)), ['inside'])
        self.assertEqual(why(id=7, name='Mining', others=(inside,)), [None])
        self.col.decks.rename(self.col.decks.get(inside), 'Verbs')
        self.assertEqual(why(id=8, name='Verbs', status='blocked', others=(self.deck,)), [None])

    def test_the_files_of_one_do_not_keep_the_next_waiting(self) -> None:
        self.assertEqual(self.send(hurry=True), ['deck/plan', 'deck/cards', 'deck/files', 'deck', 'deck/list'])
        self.assertTrue(self.left)
        self.assertEqual(self.send(status='ready')[-1], 'deck/files')
        self.assertFalse(self.left)

    def failing(self, route: str, error: SiteError):
        return lambda method, path, body: error if path.endswith(route) else self.answers(method, path, body)

    def test_when_the_site_takes_no_more_files_the_rest_goes(self) -> None:
        self.site.answers['deck'] = self.failing('/files', SiteError(429, 'enough', wait=7200))
        self.assertEqual(self.send(), ['deck/plan', 'deck/cards', 'deck/files', 'deck', 'deck/list'])
        self.assertTrue(self.left)
        self.site.answers['deck'] = self.answers
        self.assertEqual(self.send(status='ready'), [])
        with from_now(7300):
            self.assertEqual(self.send(), ['deck/plan', 'deck/files', 'deck', 'deck/files'])
            self.assertEqual(self.send(), [])

    def test_what_the_site_does_not_take(self) -> None:
        self.site.answers['deck'] = self.failing('/deck', SiteError(400, 'no'))
        # Another computer may have sent its own in between: nobody hears of the first time, and the next one can be right.
        self.assertEqual(self.send(), ['deck/plan', 'deck/cards', 'deck/files', 'deck'])
        with self.assertRaises(SiteError):
            self.send()
        self.assertEqual((self.send(status='ready'), self.send(status='blocked')), ([], []))
        with from_now(DAY + 1):
            self.assertEqual(self.send(status='blocked')[-1], 'deck')  # the window says already that it is too large
        self.site.answers['deck'] = self.answers
        self.touch('cards', self.notes[0].cards()[0].id, 5)
        self.assertEqual(self.send(), ['deck/plan', 'deck', 'deck/list', 'deck/files'])

    def test_a_file_that_arrives_later(self) -> None:
        self.notes[1]['Picture'] = '<img src="slow.webp">'
        self.col.update_note(self.notes[1])
        self.send()
        self.assertEqual(self.send(status='ready'), [])
        self.col.media.write_data('slow.webp', b'x')
        folder = self.folder / 'collection.media'
        with unittest.mock.patch.object(deck, '_changed', return_value=folder.stat().st_mtime + 9):
            self.assertEqual(self.send(), ['deck/plan', 'deck', 'deck/files'])

    def test_a_card_that_does_not_let_itself_be_drawn_stays_out(self) -> None:
        bad, real = self.notes[1].cards()[0].id, deck.draw

        def draw(col, card):
            if card == bad:
                raise ValueError('another add-on')
            return real(col, card)

        with unittest.mock.patch.object(deck, 'draw', draw):
            self.send()
        [said] = self.site.bodies('deck')
        self.assertNotIn(bad, [row[0] for row in said['cards']])
        self.assertFalse([day for day in said['days'] if bad in day['cards']])
        self.assertEqual(len(said['cards']), 2)
