"""
The add-on in the real program: Anki starts in a process of its own, without a screen and in an empty folder, with the
package that readers would install, and somebody uses it with a site made up here. Skipped where only Anki's library is.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
import unittest
import uuid
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.util import find_spec
from pathlib import Path

from support import Case
import build

SCENE = {
    'id': 's1', 'sentence': '<b>猫</b>がいる。', 'reading': '<b>猫[ねこ]</b>がいる。', 'translations': {'en': 'There is a cat.'},
    'title': 'A film', 'episode': 3, 'chapter': None, 'time': '0:12:04', 'url': 'https://nadeshiko.co/s',
    'picture': 'new.webp', 'sound': 'new.mp3', 'values': {'content_jp_highlight': '<b>猫</b>がいる。', 'image': '<img src="new.webp">'},
}
WORDS = {'decksQuery': 'deck:Mining', 'wordField': 'Expression', 'readingField': None, 'matureIntervalDays': 21}
PROFILE = {
    'deck': 'Mining', 'model': 'Mine', 'key': 'Expression', 'tags': [],
    'fields': [{'key': 'Sentence', 'value': '{content_jp_highlight}'}, {'key': 'Picture', 'value': '{image}'}],
}
# The one that the note has already, with the capital letters that Anki took away, and one that has lost its sound.
HERE, GONE = SCENE | {'id': 'OLd'}, SCENE | {'id': 's0', 'sound': 'gone.mp3'}
NOTE = {'deck': 'Mining', 'model': 'Mine', 'fields': {'Expression': '鳥'}, 'tags': ['nadeshiko'], 'media': []}
# Another add-on, which fails when it hears that something has changed.
BROKEN = '''
from aqt import gui_hooks
def fail(*_):
    raise ValueError('not ours')
gui_hooks.operation_did_execute.append(fail)
'''


class Site(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        length, server = int(self.headers.get('Content-Length', 0)), self.server
        body = json.loads(self.rfile.read(length).split(b'\n')[0] or 'null')  # after the first line, files
        route = f'{self.command} {self.path.removeprefix("/v1/addon")}'
        server.seen.append((route, self.headers.get('Authorization'), body))
        status, answer = server.answers(route)
        answer = b'' if answer is None else json.dumps(answer).encode()
        self.send_response(status)
        self.send_header('Content-Length', str(len(answer)))
        self.end_headers()
        self.wfile.write(answer)

    do_POST = do_PUT = do_DELETE = do_GET

    def log_message(self, *_: object) -> None:
        pass


@unittest.skipUnless(find_spec('aqt'), 'only the library of Anki is here')
class Program(Case):
    LINK = {'device': 'd', 'code': 'K7QX-M4PD', 'url': 'https://nadeshiko.co/link', 'expiresIn': 60, 'every': 0.5}

    def run_anki(self, what: str) -> dict:
        """What the reader of `program.py` found."""
        self.linked_again = threading.Event()
        self.site = ThreadingHTTPServer(('127.0.0.1', 0), Site)
        self.site.seen, self.site.answers, self.url = [], self.answers, f'http://127.0.0.1:{self.site.server_port}'
        threading.Thread(target=self.site.serve_forever, daemon=True).start()
        self.addCleanup(self.site.server_close)
        self.addCleanup(self.site.shutdown)
        self.card = self.study(self.add('猫', 'ねこ', '古い文', '<img src="old.webp">'), days=0)
        self.col.close()
        place = self.place = self.folder / 'anki' / 'Reader'
        (place.parent / 'addons21' / 'nadeshiko').mkdir(parents=True)
        place.mkdir()
        (self.folder / 'collection.anki2').rename(place / 'collection.anki2')
        (place / 'collection.media').mkdir()
        (place / 'collection.media' / 'old.webp').write_bytes(b'old')
        with zipfile.ZipFile(build.build(self.folder)) as package:
            package.extractall(place.parent / 'addons21' / 'nadeshiko')
        # As Anki keeps what a developer has written in its window.
        meta = {'config': {'server': self.url, 'files': self.url}}
        (place.parent / 'addons21' / 'nadeshiko' / 'meta.json').write_text(json.dumps(meta))
        (place.parent / 'addons21' / 'broken').mkdir()
        (place.parent / 'addons21' / 'broken' / '__init__.py').write_text(BROKEN)

        # With a name of its own it never talks to an Anki that is open on this computer. Older ones take that of the user.
        name = f'nadeshiko-{os.getpid()}'
        run = subprocess.Popen(
            [sys.executable, Path(__file__).with_name('program.py')], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
            env={
                'PATH': os.environ['PATH'], 'LANG': 'C.UTF-8', 'HOME': f'{self.folder}', 'XDG_RUNTIME_DIR': f'{self.folder}',
                'ANKI_BASE': f'{place.parent}', 'ANKI_SINGLE_INSTANCE_KEY': name, 'LOGNAME': name,
                'QT_QPA_PLATFORM': 'offscreen', 'QTWEBENGINE_DISABLE_SANDBOX': '1',
                'QTWEBENGINE_CHROMIUM_FLAGS': '--disable-gpu --mute-audio',
                'READER': what,
            },
        )
        self.addCleanup(run.kill)
        try:
            said, _ = run.communicate(timeout=120)
        except subprocess.TimeoutExpired:
            run.kill()
            said, _ = run.communicate()
        report = place.parent / 'report.json'
        self.assertTrue(report.exists(), said[-3000:])
        report = json.loads(report.read_text())
        self.assertEqual(report.pop('trouble'), '', (report, [route for route, *_ in self.site.seen], said[-3000:]))
        return report


class Scenes(Program):
    def answers(self, route: str) -> tuple[int, object]:
        times = [seen for seen, *_ in self.site.seen].count(route)
        if route == 'GET /files/gone.mp3':
            return 404, None
        if route == 'POST /swaps' and times == 1:
            return 503, None
        if route == 'POST /imports':
            return 404, {'code': 'NOT_FOUND'}  # the reader has called it off on the site
        if route == 'POST /words':
            # It is tried again. Then comes what this version cannot read, and only the words stay behind.
            return (503, None) if times == 1 else (200, {})
        if route == 'GET /state' and times == 2:
            # This round waits until the reader has disconnected and connected again, and its key is no longer good.
            self.linked_again.wait(30)
            return 401, None
        if route == 'GET /state' and times == 3:
            return 200, {'minVersion': '99.0.0'}  # and nothing else that this version knows
        if route == 'POST /link/claim' and times == 2:
            self.linked_again.set()
        waiting = [] if any(seen == 'POST /notes/done' for seen, *_ in self.site.seen) else [{'id': 'n1', 'note': NOTE}]
        scenes = [
            scene | {'media': [{'name': scene[name], 'url': f'{self.url}/files/{scene[name]}'} for name in ('picture', 'sound')]}
            for scene in (HERE, GONE, SCENE)
        ]
        answer = {
            'POST /link': self.LINK,
            'POST /link/claim': {'key': f'nade_KEY{times}', 'account': {'name': 'Ana'}},
            'GET /state': {
                'account': {'name': 'Ana'}, 'options': {'words': True, 'reviews': True}, 'words': WORDS, 'reviews': [WORDS],
                'imported': None, 'profiles': [PROFILE], 'waiting': len(waiting), 'onHold': False, 'minVersion': '1.0.0',
                'history': WORDS if times == 1 else None, 'decks': [],
            },
            'POST /notes/claim': {'notes': waiting},
            'POST /scenes': {'scenes': scenes, 'why': None},
            'POST /swaps': {'allowed': True, 'limit': 10, 'resetAtUtc': '2027-01-01T00:00:00.000Z'},
        }.get(route, 'a file' if route.startswith('GET /files/') else None)
        return 204 if answer is None else 200, answer

    def test_a_reader_connects_and_changes_a_scene(self) -> None:
        report = self.run_anki('scenes')
        self.assertEqual(report, {
            'code': 'K7QX-M4PD', 'opened': ['https://nadeshiko.co/link'] * 2, 'title': 'Connected as Ana', 'note': 'nadeshiko-n1',
            'went': ['1 new note', 'Something went wrong in this add-on. It will try again by itself.'],
            # The button says it too, and is not there while reviewing.
            'button': ['waits', 'Nadeshiko Sync (!)'], 'reviewing': None,
            'before': '古い文', 'gone': 'Something went wrong on Nadeshiko.', 'failed': 'Something went wrong on Nadeshiko.',
            'after': '<b>猫</b>がいる。', 'undo': 'Another scene', 'undone': '古い文', 'closed': '古い文',
            'end': ['Connected as Ana', 'This version of the add-on no longer works. Update it in Tools → Add-ons.'],
            'uncaught': ["ValueError('not ours')"],
        })
        heard = [route for route, *_ in self.site.seen]
        after = heard.index('GET /state')
        self.assertEqual(heard[after + 1:after + 9], [
            'PUT /collection', 'POST /imports', 'POST /notes/claim', 'POST /notes/done', 'POST /notes/claim', 'POST /words',
            'POST /words', 'POST /reviews',
        ])
        self.assertEqual(
            [body['action'] for route, _, body in self.site.seen if route == 'POST /swaps'],
            ['reserve', 'reserve', 'confirm', 'reserve', 'release'],
        )
        self.assertEqual({key for route, key, _ in self.site.seen if route.startswith(('GET /files', 'POST /link'))}, {None})
        self.assertNotIn(b'nade_KEY', (self.place / 'collection.anki2').read_bytes())
        self.assertIn('nade_KEY2', (self.place / 'nadeshiko.json').read_text())


class DeckOnTheSite(Program):
    """Its reader chooses it there once they have connected, and answers a card."""

    def answers(self, route: str) -> tuple[int, object]:
        heard = [route for route, *_ in self.site.seen]
        body = self.site.seen[-1][2]
        if route == 'GET /state':
            status = 'ready' if 'PUT /deck' in heard else 'asked'
            waits = status == 'ready' and 'POST /deck/answers/done' not in heard
            # The first time that there are answers, nothing goes into any Anki.
            on_hold = waits and heard[heard.index('PUT /deck'):].count(route) == 1
            return 200, {
                'account': {'name': 'Ana'}, 'options': {'words': False, 'reviews': False}, 'words': None, 'reviews': [], 'imported': None,
                'profiles': [], 'waiting': 0, 'onHold': on_hold, 'minVersion': '1.0.0', 'history': None,
                'decks': [] if heard.count(route) < 3 else [
                    {
                        'id': 5, 'name': 'Mining', 'ankiId': self.deck if status == 'ready' else None, 'status': status,
                        'answers': int(waits), 'turnOnFsrs': status == 'asked',
                    },
                    # One that the reader has stopped is there too.
                    {'id': 6, 'name': 'Core', 'ankiId': 99, 'status': 'paused', 'answers': 0, 'turnOnFsrs': False},
                ],
                # And one that is only there now is still without what its cards had here.
                'kept': int('PUT /deck' in heard and 'POST /kept/files' not in heard),
            }
        if route == 'GET /kept':
            came = 'POST /kept/done' in heard
            files = [[self.card.id, 0, 'old.webp', 3, 90]] if came else []
            return 200, {'decks': [] if came else [{'id': 90, 'cards': [self.card.id, 7]}], 'files': files}
        if route == 'POST /kept/files':
            return 200, {'saved': 1, 'full': False}
        if route == 'POST /deck/plan':
            return 200, {'cards': [card for card, _ in body['cards']], 'styles': body['styles'], 'files': [name for name, *_ in body['files']]}
        if route == 'POST /deck/log':
            return 200, {'parts': [part for part, *_ in body['parts']]}
        if route == 'POST /deck/answers/claim' and heard.count(route) == 1:
            return 200, {'answers': [], 'wait': 2}
        if route == 'POST /deck/answers/claim':
            answer = {'id': str(uuid.UUID(int=5)), 'card': self.card.id, 'at': round(time.time() * 1000) - 600_000}
            return 200, {'answers': [answer | {'rating': 3, 'interval': 12, 'steps': False, 'ms': 4000}], 'wait': None}
        if route.startswith('POST /link'):
            return 200, {'key': 'nade_KEY1', 'account': {'name': 'Ana'}} if 'claim' in route else self.LINK
        return 204, None

    def test_the_answers_of_the_site_come_in_and_go_back(self) -> None:
        report = self.run_anki('deck')
        self.assertGreater(report.pop('backups'), 0)
        self.assertEqual(report, {
            'code': 'K7QX-M4PD', 'opened': ['https://nadeshiko.co/link'], 'title': 'Connected as Ana', 'name': 'Mining, Core',
            'held': 'Mining: You can review it here and on Nadeshiko.\nCore: Paused on Nadeshiko.', 'fsrs': True, 'added': 1, 'undo': 'Answers from Nadeshiko', 'list': ['1 answer'],
            'buttons': [
                ['off', 'Nadeshiko Sync', 'Connect Anki to your Nadeshiko account'], ['waits', 'Nadeshiko Sync (1)'],
                ['ready', 'Nadeshiko Sync'], ['ready', 'Nadeshiko Sync'],
            ],
            'narrow': 1,
            # Anki's own, by itself, once nothing has changed there for a while.
            'syncs': [0, 1],
            'enabled': [False, True], 'left': 0, 'uncaught': ["ValueError('not ours')"],
            'where': [f'Nadeshiko Sync · {self.url.removeprefix("http://")}', 'Nadeshiko Sync'], 'help': True,
        })
        self.assertEqual(self.site.seen[-1], ('DELETE /link', 'Bearer nade_KEY1', None))
        # The first time, the site hears what decks there are before anything else.
        heard = [route for route, *_ in self.site.seen]
        self.assertEqual(heard[heard.index('GET /state'):][:4], ['GET /state', 'PUT /collection', 'GET /state', 'GET /state'])
        self.assertFalse([body for route, _, body in self.site.seen if route == 'PUT /deck' and 'blocked' in body])
        # The list of the whole deck comes after the cards of today, and again with the answer.
        self.assertLess(heard.index('PUT /deck'), heard.index('PUT /deck/list'))
        first, second, *_ = [body for route, _, body in self.site.seen if route == 'PUT /deck/list']
        self.assertEqual([card['word'] for card in first['cards']], ['猫'])
        self.assertEqual([sum(day[1] for day in body['history']) for body in (first, second)], [1, 2])
        last = [body for route, _, body in self.site.seen if route == 'PUT /deck/log'][-1]
        self.assertEqual({card for _, card, *_ in last['answers']}, {self.card.id})
        [done] = [body for route, _, body in self.site.seen if route == 'POST /deck/answers/done']
        self.assertEqual([*done['results'][0]], ['id', 'row'])
        # What the site did not have of one that has left comes once, and with nothing to press.
        kept = {route: body for route, _, body in self.site.seen if route.startswith('POST /kept')}
        self.assertEqual([route for route in heard if 'kept' in route], ['GET /kept', 'POST /kept/notes', 'POST /kept/done', 'GET /kept', 'POST /kept/files'])
        self.assertEqual([note['fields'][2] for note in kept['POST /kept/notes']['notes']], ['古い文'])
        self.assertEqual(kept['POST /kept/done'], {'deck': 90, 'gone': [7]})
        self.assertEqual(kept['POST /kept/files'], {'files': [[self.card.id, 0, 3]]})
        self.assertFalse((self.place / 'nadeshiko-copy').exists())
