from __future__ import annotations

import base64
import time
from unittest import mock

from support import OFFLINE, Case, Room, Site
from nadeshiko.client import SiteError
from nadeshiko.notes import add, receive
from nadeshiko.waiting import HELD


class Receive(Case):
    def note(self, word: str, **changes) -> dict:
        fields = {'Expression': word, 'Sentence': f'<b>{word}</b>がいる。', 'Picture': '<img src="abc.webp">', 'Nowhere': 'x'}
        return {
            'deck': 'Mining', 'model': 'Mine', 'fields': fields, 'tags': ['nadeshiko', 'phone'],
            'media': [{'name': 'abc.webp', 'url': 'https://files/abc.webp'}],
        } | changes

    def receive(self, notes: dict[str, dict], get=lambda url: b'picture') -> tuple[int, dict[str, dict]]:
        """How many are new, and what the site is told of each."""
        waiting = [{'id': name, 'note': note} for name, note in notes.items()]
        site = Site(notes=lambda method, path, body: {'notes': [waiting.pop() for _ in waiting[:20]]} if 'claim' in path else None)
        new = receive(self.room, site, get, 'Scenes')
        return new, {result['id']: result for body in site.bodies('notes/done') for result in body['results']}

    def test_a_note_comes_whole_and_one_undo_takes_it_back(self) -> None:
        new, results = self.receive({'n1': self.note('猫'), 'n2': self.note('犬')})
        note = self.col.get_note(results['n1']['noteId'])
        self.assertEqual((new, results['n1']['error']), (2, None))
        self.assertEqual(note.values(), ['猫', '', '<b>猫</b>がいる。', '<img src="abc.webp">'])
        self.assertEqual((note.guid, note.tags), ('nadeshiko-n1', ['nadeshiko', 'phone']))
        self.assertEqual(self.col.decks.name(note.cards()[0].did), 'Mining')
        self.assertTrue(self.col.media.have('abc.webp'))
        self.assertEqual(self.col.undo_status().undo, 'Scenes')
        self.col.undo()
        self.assertEqual(self.col.note_count(), 0)

    def test_one_that_comes_twice_is_one(self) -> None:
        _, first = self.receive({'n1': self.note('猫')})
        new, again = self.receive({'n1': self.note('猫')})
        self.assertEqual((new, again), (0, first))

    def test_the_site_hears_why_one_could_not_be_added(self) -> None:
        there = self.add('犬')
        self.kind('Gaps', ('Text',), ['{{cloze:Text}}'], cloze=True)
        self.col.decks.new_filtered('Cram')
        _, results = self.receive({
            'type': self.note('猫', model='Gone'),
            'deck': self.note('猫', deck='Cram'),
            'deck inside': self.note('猫', deck='Cram::Mining'),
            'empty': self.note(' '),
            'duplicate': self.note('犬'),
            'cloze': self.note('猫', model='Gaps', fields={'Text': '猫がいる'}),
        })
        self.assertEqual({name: result['error'] for name, result in results.items()}, {name: name.split()[0] for name in results})
        self.assertEqual(results['duplicate']['noteId'], there.id)
        self.assertEqual(self.col.note_count(), 1)

    def test_a_deck_that_is_gone_is_made_again(self) -> None:
        _, results = self.receive({'n1': self.note('猫', deck='Old::Mining')})
        card = self.col.get_note(results['n1']['noteId']).cards()[0]
        self.assertEqual(self.col.decks.name(card.did), 'Old::Mining')

    def test_a_name_that_another_file_has(self) -> None:
        self.col.media.write_data('abc.webp', b'another picture')
        _, results = self.receive({'n1': self.note('猫')})
        picture = self.col.get_note(results['n1']['noteId'])['Picture']
        self.assertNotEqual(picture, '<img src="abc.webp">')
        name = picture.removeprefix('<img src="').removesuffix('">')
        self.assertEqual((self.folder / 'collection.media' / name).read_bytes(), b'picture')

    def test_a_file_that_is_gone_and_one_that_did_not_arrive(self) -> None:
        def gone(url: str) -> bytes:
            raise SiteError(404, 'not there')

        def offline(url: str) -> bytes:
            raise OFFLINE

        self.assertEqual(self.receive({'n1': self.note('猫')}, gone)[1]['n1']['error'], 'files')
        with self.assertRaises(SiteError) as raised:
            self.receive({'n1': self.note('猫')}, offline)
        # Of a file, and not of the site: 0 would stop the words and the reviews too.
        self.assertEqual((raised.exception.status, self.col.note_count()), (502, 0))

    def test_a_file_that_is_refused_does_not_keep_the_others_waiting(self) -> None:
        def refused(url: str) -> bytes:
            if 'refused' in url:
                raise SiteError(403, 'Forbidden')
            return b'picture'

        media = [{'name': 'abc.webp', 'url': 'https://files/refused.webp'}]
        with self.assertRaises(SiteError) as raised:
            self.receive({'n1': self.note('猫'), 'n2': self.note('犬', media=media), 'n3': self.note('鳥')}, refused)
        self.assertEqual((raised.exception.status, self.col.db.list('select sfld from notes order by id')), (502, ['鳥', '猫']))

    def test_a_file_that_comes_inside(self) -> None:
        sound = {'name': 'abc.wav', 'data': base64.b64encode(b'sound').decode()}
        self.receive({'n1': self.note('猫', media=[sound])}, get=None)
        self.assertEqual((self.folder / 'collection.media' / 'abc.wav').read_bytes(), b'sound')

    def test_nothing_is_taken_while_the_reader_reviews(self) -> None:
        self.room.reviewing = True
        self.assertEqual(self.receive({'n1': self.note('猫')}), (0, {}))

    def test_none_goes_in_long_after_it_was_taken(self) -> None:
        change = self.room.change

        def once_they_stop_reviewing(op):
            with mock.patch('time.time', return_value=time.time() + HELD + 1):
                return change(op)

        with mock.patch.object(self.room, 'change', once_they_stop_reviewing):
            self.assertEqual(self.receive({'n1': self.note('猫')}), (0, {}))
        self.assertEqual(self.receive({'n1': self.note('猫')})[0], 1)

    def test_two_of_the_same_word_see_each_other(self) -> None:
        results = add(self.col, [('a', self.note('猫'), {}), ('b', self.note('猫'), {})], 'Scenes').results
        self.assertEqual([result['error'] for result in results], [None, 'duplicate'])
