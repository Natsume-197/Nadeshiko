from __future__ import annotations

import gzip
import json
import socket
import struct
import threading
import time
import unittest
import unittest.mock
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import support
from nadeshiko import client
from nadeshiko.client import Client, SiteError, fetch


class Handler(BaseHTTPRequestHandler):
    """Every way of answering badly."""

    protocol_version = 'HTTP/1.1'

    def do_POST(self) -> None:
        length = int(self.headers.get('Content-Length', 0))
        self.server.seen.append((self.path, dict(self.headers), self.rfile.read(length)))
        getattr(self, self.path.strip('/').replace('-', '_'))()

    do_GET = do_POST

    def give(self, status: int, data: bytes = b'{"ok": true}', length: int | None = None, **headers: str) -> None:
        self.send_response(status)
        for name, value in headers.items():
            self.send_header(name.replace('_', '-'), value)
        self.send_header('Content-Length', str(len(data) if length is None else length))
        self.end_headers()
        self.wfile.write(data)

    fine = lambda self: self.give(200)
    nothing = lambda self: self.give(204, b'')
    refused = lambda self: self.give(410, b'{"status": "refused"}')
    broken = lambda self: self.give(500, b'<html>')
    too_many = lambda self: self.give(429, b'{}', Retry_After='90')
    a_date = lambda self: self.give(503, b'{}', Retry_After='Wed, 21 Oct 2026 07:28:00 GMT')
    hotel = lambda self: self.give(200, b'<html>Welcome</html>')
    elsewhere = lambda self: self.give(302, b'', Location=f'{self.server.other}/fine')
    huge = lambda self: self.give(200, b' ' * 3000)

    def cut(self) -> None:
        self.give(200, b'{"half": ', length=1000)
        self.close_connection = True

    def drips(self) -> None:
        self.give(200, b'', length=1000)
        for _ in range(30):
            self.wfile.write(b' ')
            time.sleep(0.05)

    def cut_error(self) -> None:
        self.give(503, b'{"half": ', length=1000, Retry_After='30')
        self.connection.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack('ii', 1, 0))  # hangs up at once
        self.close_connection = True

    def stumbles(self) -> None:
        tries = sum(path == '/stumbles' for path, *_ in self.server.seen)
        self.give(200) if tries == 3 else self.give(502, b'') if tries == 2 else self.give(429, b'{}', Retry_After='7')

    def log_message(self, *_: object) -> None:
        pass


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, *_: object) -> None:
        """Those who hang up on it are part of the test."""


class Talking(unittest.TestCase):
    def setUp(self) -> None:
        self.server, self.other = self.start(), self.start()
        self.server.other = self.url(self.other)
        self.site = Client(self.url(self.server), 'Nadeshiko-Anki/test', 'nade_key')

    def start(self) -> Server:
        server = Server(('127.0.0.1', 0), Handler)
        server.seen = []
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return server

    @staticmethod
    def url(server: Server) -> str:
        return f'http://127.0.0.1:{server.server_port}'

    def fails(self, path: str, **options: float) -> SiteError:
        with self.assertRaises(SiteError) as failed:
            self.site.ask('POST', path, {}, **options)
        return failed.exception

    def test_it_says_who_it_is_and_sends_japanese_as_it_is(self) -> None:
        self.assertEqual(self.site.ask('POST', '/fine', {'word': '猫'}), {'ok': True})
        self.assertIsNone(self.site.ask('GET', '/nothing'))
        path, headers, body = self.server.seen[0]
        self.assertEqual((headers['Authorization'], headers['User-Agent']), ('Bearer nade_key', 'Nadeshiko-Anki/test'))
        self.assertEqual((json.loads(body), '猫'.encode() in body), ({'word': '猫'}, True))

    def test_something_large_goes_packed(self) -> None:
        words = ['猫'] * 20_000
        self.site.ask('POST', '/fine', words)
        _, headers, body = self.server.seen[0]
        self.assertEqual((headers['Content-Encoding'], json.loads(gzip.decompress(body))), ('gzip', words))

    def test_bytes_go_as_they_are(self) -> None:
        files = b'{"deck": 1}\n' + bytes(range(256)) * 200
        self.site.insist('POST', '/fine', files)
        _, headers, body = self.server.seen[0]
        self.assertEqual((headers['Content-Type'], 'Content-Encoding' in headers, body), ('application/octet-stream', False, files))

    def test_what_the_site_says_when_it_refuses(self) -> None:
        self.assertEqual((self.fails('/refused').status, self.fails('/refused').answer), (410, {'status': 'refused'}))
        self.assertEqual((self.fails('/broken').status, self.fails('/broken').answer), (500, None))
        self.assertEqual((self.fails('/too-many').status, self.fails('/too-many').wait), (429, 90))
        self.assertEqual(self.fails('/a-date').wait, 0)
        cut = self.fails('/cut-error')
        self.assertEqual((cut.status, cut.wait, cut.answer), (503, 30, None))

    def test_an_answer_that_is_not_ours_is_no_answer(self) -> None:
        for path, of_a_file in (('/hotel', 502), ('/cut', 0)):
            self.assertEqual(self.fails(path).status, 0, path)
            with self.assertRaises(SiteError) as failed:
                fetch(f'{self.url(self.server)}{path}', 'test', files=self.url(self.server))
            self.assertEqual(failed.exception.status, of_a_file, path)
        with unittest.mock.patch.object(client, 'LARGEST', 1000):
            self.assertEqual(self.fails('/huge').status, 0)
        self.assertEqual(self.fails('/drips', slowest=0.3).status, 0)
        self.server.shutdown(), self.server.server_close()
        self.assertEqual(self.fails('/fine').status, 0)

    def test_the_key_never_goes_anywhere_else(self) -> None:
        self.assertEqual(self.fails('/elsewhere').status, 302)
        with self.assertRaises(SiteError):
            fetch(f'{self.url(self.other)}/fine', 'test', files=self.url(self.server))
        self.assertEqual(self.other.seen, [])
        self.assertEqual(fetch(f'{self.url(self.server)}/fine', 'test', files=self.url(self.server)), b'{"ok": true}')
        self.assertNotIn('Authorization', self.server.seen[-1][1])

    def test_a_piece_of_something_large_is_tried_again(self) -> None:
        with unittest.mock.patch.object(client.time, 'sleep') as slept:
            self.assertEqual(self.site.insist('POST', '/stumbles', {}), {'ok': True})
            self.assertEqual([call.args[0] for call in slept.call_args_list], [7, 15])
            with self.assertRaises(SiteError):
                self.site.insist('POST', '/refused', {})
        self.assertEqual(sum(path == '/refused' for path, *_ in self.server.seen), 1)
