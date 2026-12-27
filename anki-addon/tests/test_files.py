from __future__ import annotations

import json
import unicodedata
import unittest.mock

from support import OFFLINE, Case, Site
from nadeshiko import files
from nadeshiko.files import Media, send_files


class Files(Case):
    def setUp(self) -> None:
        super().setUp()
        self.place = self.folder / 'media'
        self.place.mkdir()
        self.media, self.site = Media(self.place), Site()

    def file(self, name: str, content: bytes = b'x') -> str:
        (self.place / name).write_bytes(content)
        return name

    def pieces(self) -> list[tuple[list, bytes]]:
        said = []
        for body in self.site.bodies('deck/files'):
            head, content = body.split(b'\n', 1)
            said.append((json.loads(head)['files'], content))
        return said

    def test_all_the_ways_of_naming_one(self) -> None:
        named = self.media.named(
            '''<img src="a b.webp"><img src='c%20d.png'><IMG SRC=e.gif alt=x><img src="f&amp;g.jpg?1#2"><object data="h.svg"></object>''',
            '''<img src="https://x.co/i.png"><img src="data:image/png;base64,AAAA"><video poster="j.webp"></video>''',
            '''@font-face { src: url("_font.woff2") } .a { background: url( _back.png ) } @import url('_more.css');''',
            '''<script>const list = ['_kanji.json'];</script>''',
        )
        self.assertEqual(
            [name for name in named if name],
            ['a b.webp', 'c d.png', 'e.gif', 'f&g.jpg', 'h.svg', 'j.webp', '_font.woff2', '_back.png', '_more.css', '_kanji.json'],
        )

    def test_a_style_brings_its_own(self) -> None:
        self.file('_more.css', b'@font-face { src: url("_font.woff2") } @import "_other.css";')
        self.file('_other.css', b'body { background: url(plain.png) }')
        self.file('_kanji.js', '"_strokes.json" "not_this.json"'.encode())
        for name in ('_font.woff2', 'plain.png', '_strokes.json', 'not_this.json'):
            self.file(name)
        self.assertEqual({*self.media.here(['_more.css', '_kanji.js', 'gone.png'])}, {'_more.css', '_other.css', '_font.woff2', 'plain.png', '_kanji.js', '_strokes.json'})

    def test_nothing_out_of_the_folder(self) -> None:
        (self.folder / 'secret').write_text('x')
        (self.place / 'inside').mkdir()
        self.file('empty.png', b'')
        self.assertEqual(self.media.here(['../secret', str(self.folder / 'secret'), '..', '.', 'inside', 'empty.png', 'x' * 300, 'a\0b', '']), [])

    def test_the_name_has_the_form_that_the_site_uses(self) -> None:
        name = self.file(unicodedata.normalize('NFD', 'が.mp3'))
        self.assertEqual(self.media.mark(name)[0], unicodedata.normalize('NFC', name))
        self.assertEqual(send_files(self.site, 5, self.media, [name], lambda: True), [])
        [(marks, _)] = self.pieces()
        self.assertEqual(marks[0][0], unicodedata.normalize('NFC', name))

    def test_they_go_in_pieces(self) -> None:
        went: list[int] = []
        names = [self.file(f'{n}.png', bytes([n]) * 40) for n in range(5)]
        with unittest.mock.patch.object(files, 'PIECE', 100):
            self.assertEqual(send_files(self.site, 5, self.media, names, lambda: True, went.append), [])
        self.assertEqual([[mark[0] for mark in marks] for marks, _ in self.pieces()], [['0.png', '1.png'], ['2.png', '3.png'], ['4.png']])
        self.assertEqual((self.pieces()[0][1], went), (b'\0' * 40 + b'\1' * 40, [2, 2, 1]))

    def test_one_that_is_too_large_or_gone_is_skipped(self) -> None:
        names = [self.file('large.mp4', b'x' * 200), self.file('gone.png'), self.file('good.png')]
        self.media.here(names)
        (self.place / 'gone.png').unlink()
        with unittest.mock.patch.object(files, 'LARGEST', 100):
            self.assertEqual(send_files(self.site, 5, self.media, names, lambda: True), [])
        self.assertEqual([[mark[0] for mark in marks] for marks, _ in self.pieces()], [['good.png']])

    def test_it_stops_where_it_is_told(self) -> None:
        names = [self.file(f'{n}.png', b'x' * 60) for n in range(3)]
        turns = iter([True, False])
        with unittest.mock.patch.object(files, 'PIECE', 100):
            self.assertEqual(send_files(self.site, 5, self.media, names, lambda: next(turns)), ['1.png', '2.png'])
        self.site.answers['deck'] = OFFLINE
        with self.assertRaises(type(OFFLINE)):
            send_files(self.site, 5, self.media, names, lambda: True)
