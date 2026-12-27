from __future__ import annotations

import json
import random
import unicodedata
import unittest.mock

from support import OFFLINE, Case, Site
from aqt.qt import QBuffer, QImage, QIODevice
from nadeshiko import kept
from nadeshiko.client import SiteError
from nadeshiko.kept import Kept, smaller

QUERY = {'wordField': 'Expression', 'readingField': None}


def picture(width: int, height: int) -> bytes:
    """Its upper half is transparent, and the other one noise, which takes many bytes."""
    half = width * height * 2
    image = QImage(bytes(half) + random.Random(1).randbytes(half), width, height, QImage.Format.Format_ARGB32)
    written = QBuffer()
    written.open(QIODevice.OpenModeFlag.WriteOnly)
    assert image.save(written, 'PNG')
    return bytes(written.data())


class Bring(Case):
    """The site waits for cards of one deck, and then for the files that their notes name."""

    def setUp(self) -> None:
        super().setUp()
        self.media = self.folder / 'collection.media'
        self.site = Site(kept=self.answers)
        self.wanted: list[int] = []
        self.files: list[list] = []
        self.full = False
        self.kept = Kept(self.sent)

    def answers(self, method: str, path: str, body: object) -> object:
        if method == 'GET':
            return {'decks': [{'id': 7, 'cards': self.wanted}] if self.wanted else [], 'files': [] if self.wanted else self.files}
        if path.endswith('/notes'):
            sent = {note['card'] for note in body['notes']}
            self.wanted = [card for card in self.wanted if card not in sent]
        elif path.endswith('/done'):
            self.wanted = []
        elif path.endswith('/files'):
            there = {(card, file) for card, file, _ in json.loads(body.split(b'\n', 1)[0])['files']}
            self.files = [one for one in self.files if (one[0], one[1]) not in there]
            return {'saved': len(there), 'full': self.full}
        return None

    def bring(self, count: int = 1) -> bool:
        self.site.asked = []
        return self.kept.bring(self.room, self.site, count, QUERY)

    def file(self, name: str, content: bytes = b'x' * 2000) -> str:
        (self.media / name).write_bytes(content)
        return name

    def pieces(self) -> list[tuple[list, bytes]]:
        said = []
        for body in self.site.bodies('kept/files'):
            line, content = body.split(b'\n', 1)
            said.append((json.loads(line)['files'], content))
        return said

    def test_the_notes_go_as_they_are_with_the_size_of_their_files(self) -> None:
        self.file('a b.png'), self.file('cat.mp3', b'1234'), self.file('r&b.mp3', b'12')
        cat = self.add('猫', 'ねこ', '<b>猫</b>がいる[sound:cat.mp3]', '<img src="a%20b.png"><img src="gone.png">')
        dog = self.add('犬', 'いぬ', '犬がいる[sound:r&amp;b.mp3]')
        self.add('鳥')
        self.wanted = [cat.cards()[0].id, dog.cards()[0].id, 5]
        self.assertFalse(self.bring())
        [body] = self.site.bodies('kept/notes')
        self.assertEqual((body['deck'], body['fields'], body['word']), (7, [*self.FIELDS], 0))
        self.assertEqual([sample[0] for sample in body['samples']], ['猫', '犬', '鳥'])
        self.assertEqual(body['notes'][0], {'card': cat.cards()[0].id, 'guid': cat.guid, 'fields': cat.fields})
        self.assertEqual(sorted(body['files']), [('a b.png', 2000), ('cat.mp3', 4), ('r&b.mp3', 2)])
        self.assertEqual(self.site.bodies('kept/done'), [{'deck': 7, 'gone': [5]}])
        self.assertEqual(self.sent.get('kept'), [7])

    def test_another_anki_says_nothing_and_does_not_ask_again(self) -> None:
        self.wanted = [5, 6]
        self.assertFalse(self.bring(2))
        self.assertEqual([path for _, path, _ in self.site.asked], ['/v1/addon/kept'])
        self.assertFalse(self.bring(2))
        self.assertEqual(self.site.asked, [])
        # Until there is something else, or some time later.
        self.bring(3)
        self.assertEqual(len(self.site.asked), 1)
        with unittest.mock.patch.object(kept.time, 'monotonic', return_value=kept.time.monotonic() + kept.AGAIN + 1):
            self.bring(3)
        self.assertEqual(len(self.site.asked), 1)

    def test_each_type_goes_apart_and_large_ones_in_pieces(self) -> None:
        self.kind('Other', ('Kanji', 'Line'), ['{{Kanji}}'])
        notes = [self.add('猫', '', 'x' * 20_000), self.add('犬', '', 'y' * 20_000), self.add('鳥', '鳥だ', kind='Other')]
        self.wanted = [note.cards()[0].id for note in notes]
        with unittest.mock.patch.object(kept, 'PIECE', 15_000):
            self.bring()
        bodies = self.site.bodies('kept/notes')
        self.assertEqual([[note['fields'][0] for note in body['notes']] for body in bodies], [['猫'], ['犬'], ['鳥']])
        self.assertEqual([len(body['fields']) for body in bodies], [4, 4, 2])
        self.assertEqual(len(bodies[0]['notes'][0]['fields'][2]), kept.LONGEST_FIELD)
        self.assertEqual(len(bodies[0]['samples'][0][2]), kept.LONGEST_SAMPLE)

    def test_it_goes_on_where_it_was_cut(self) -> None:
        notes = [self.add(word) for word in '猫犬鳥']
        self.wanted = [note.cards()[0].id for note in notes]
        with unittest.mock.patch.object(kept, 'AT_ONCE', 1):
            # Anki closes after the first.
            ask, self.site.insist = self.site.insist, lambda *asked: (setattr(self.room, 'closed', True), self.site.ask(*asked))[1]
            self.assertTrue(self.bring(3))
            self.assertEqual(len(self.site.bodies('kept/notes')), 1)
            self.assertEqual((self.site.bodies('kept/done'), self.sent.get('kept')), ([], None))
            self.room.closed, self.site.insist = False, ask
            self.assertFalse(self.bring(2))
        self.assertEqual(len(self.site.bodies('kept/notes')), 2)
        self.assertEqual(self.site.bodies('kept/done'), [{'deck': 7, 'gone': []}])

    def test_the_files_go_in_their_order_and_the_lost_ones_are_said(self) -> None:
        self.sent.set(kept=[7])
        self.file('a.png', b'a' * 1500), self.file(unicodedata.normalize('NFD', 'が.mp3'), b'bb')
        self.files = [[1, 0, 'a.png', 1500, 7], [1, 1, 'が.mp3', 2, 7], [2, 0, 'gone.png', 9, 7], [3, 0, 'gone.png', 9, 8]]
        self.assertFalse(self.bring())
        # That of the other deck is for the Anki that brought it.
        self.assertEqual(self.pieces(), [([[1, 0, 1500], [1, 1, 2], [2, 0, 0]], b'a' * 1500 + b'bb')])
        self.assertEqual(self.files, [[3, 0, 'gone.png', 9, 8]])

    def test_the_files_go_in_pieces(self) -> None:
        self.files = [[n, 1, self.file(f'{n}.mp3', b'x' * 900), 900, 7] for n in range(5)]
        with unittest.mock.patch.object(kept, 'PIECE_OF_FILES', 2000):
            self.bring()
        self.assertEqual([len(marks) for marks, _ in self.pieces()], [2, 2, 1])
        self.files = [[n, 1, f'{n}.mp3', 900, 7] for n in range(5)]
        with unittest.mock.patch.object(kept, 'MOST_FILES', 4):
            self.bring(2)
        self.assertEqual([len(marks) for marks, _ in self.pieces()], [4, 1])

    def test_it_stops_when_there_is_no_room(self) -> None:
        self.files, self.full = [[n, 1, self.file(f'{n}.mp3'), 2000, 7] for n in range(5)], True
        with unittest.mock.patch.object(kept, 'MOST_FILES', 2):
            self.assertFalse(self.bring())
        self.assertEqual(len(self.pieces()), 1)

    def test_nothing_out_of_the_folder(self) -> None:
        (self.folder / 'secret.png').write_bytes(b'x' * 2000)
        self.sent.set(kept=[7])
        self.files = [[1, 0, '../secret.png', 2000, 7], [1, 1, str(self.folder / 'secret.png'), 2000, 7]]
        self.bring()
        self.assertEqual(self.pieces(), [([[1, 0, 0], [1, 1, 0]], b'')])

    def test_a_site_that_does_not_answer_is_heard(self) -> None:
        self.site.answers['kept'] = OFFLINE
        with self.assertRaises(SiteError):
            self.bring()


class Smaller(Case):
    def test_a_large_picture_is_made_smaller(self) -> None:
        large = picture(1600, 800)
        self.assertGreater(len(large), kept.LARGE)
        small = smaller(large)
        self.assertLess(len(small), len(large))
        self.assertEqual(small[8:12], b'WEBP')
        image = QImage.fromData(small)
        self.assertEqual((image.width(), image.height()), (1280, 640))

    def test_where_qt_writes_no_webp_it_is_a_jpeg_on_white(self) -> None:
        write = kept._written
        with unittest.mock.patch.object(kept, '_written', lambda image, kind: b'' if kind == 'WEBP' else write(image, kind)):
            small = smaller(picture(1000, 700))
        self.assertEqual(small[:2], b'\xff\xd8')
        self.assertGreater(QImage.fromData(small).pixelColor(500, 1).lightness(), 100)

    def test_the_rest_stays_as_it_is(self) -> None:
        for content in (b'', b'x' * 200_000, picture(50, 50), b'GIF89a' + b'x' * 200_000, b'\x89PNG....acTL' + b'x' * 200_000):
            self.assertIs(smaller(content), content)
