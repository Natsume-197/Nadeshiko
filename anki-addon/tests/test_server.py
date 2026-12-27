from __future__ import annotations

import json
import re
import tempfile
import threading
import unittest
import unittest.mock
from pathlib import Path

import support
from nadeshiko import account, server
from nadeshiko.client import SiteError
from nadeshiko.server import OURS, Server
from nadeshiko.store import Store

HERE = Server('http://localhost:5100', OURS.files)
FOLDER = Path(server.__file__).parent


class Addresses(unittest.TestCase):
    def set_to(self, config: object) -> Server:
        with unittest.mock.patch.object(server, 'mw') as mw:
            mw.addonManager.getConfig.return_value = config
            return server.server()

    def test_it_is_the_real_one_unless_somebody_says_otherwise(self) -> None:
        self.assertEqual(self.set_to(json.loads((FOLDER / 'config.json').read_text())), OURS)
        for nothing in (None, {}, {'server': ''}, {'server': 5100}):
            self.assertEqual(self.set_to(nothing), OURS)
        self.assertEqual(self.set_to({'server': ' http://localhost:5100/ '}), HERE)
        self.assertEqual(self.set_to({'files': 'https://files.test'}), Server(OURS.site, 'https://files.test'))

    def test_a_key_never_travels_in_the_open(self) -> None:
        """What Anki's window takes and what is used are the same."""
        window = json.loads((FOLDER / 'config.schema.json').read_text())['definitions']['address']['pattern']
        for address, fine in {
            'https://nadeshiko.test': True, 'http://localhost:3100': True, 'http://127.0.0.1:5100/': True, 'http://localhost': True,
            'http://nadeshiko.test': False, 'http://192.168.1.5:5100': False, 'http://localhost.evil.test': False,
            'http://localhost:5100@evil.test': False, 'https://a.test/path': False, 'localhost:5100': False, 'file:///etc': False,
        }.items():
            self.assertEqual(bool(re.search(window, address)), fine, address)
            self.assertEqual(self.set_to({'server': address}).site != OURS.site, fine, address)


class Moving(unittest.TestCase):
    """One who is connected, and whose Anki then has another server."""

    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.store = Store(Path(folder.name) / 'nadeshiko.json')
        self.asked: list[tuple] = []
        self.answer = lambda path: None
        test = self

        class Client:
            def __init__(self, site: str, about: str, key: str | None = None) -> None:
                self.site, self.key = site, key

            def ask(self, method: str, path: str, body: object = None) -> object:
                test.asked.append((self.site, self.key, method, path))
                return test.answer(path)

        def aside(work, done, failed) -> None:
            try:
                result = work()
            except SiteError as error:
                failed(error)
            else:
                done(result)

        for name, double in {'Client': Client, 'aside': aside, 'openLink': lambda url: None}.items():
            patch = unittest.mock.patch.object(account, name, double)
            patch.start()
            self.addCleanup(patch.stop)
        patch = unittest.mock.patch.object(account, 'mw')
        patch.start().taskman.run_on_main = lambda act: act()
        self.addCleanup(patch.stop)

    def account(self, where: Server) -> account.Account:
        return account.Account(self.store, where, 'test', {}, lambda: self.asked.append(('linked',)))

    def test_the_key_goes_back_to_the_one_that_gave_it_and_to_no_other(self) -> None:
        self.store.set(key='nade_real', account='Ana', profiles=[1])
        mine = self.account(OURS)
        mine.move(OURS)
        self.assertEqual((mine.key, self.asked), ('nade_real', []))
        mine.move(HERE)
        self.assertEqual(self.asked, [(OURS.site, 'nade_real', 'DELETE', '/v1/addon/link')])
        self.assertEqual((mine.key, mine.name, mine.site().key), (None, '', None))

    def test_also_when_it_was_changed_with_anki_closed_and_without_network(self) -> None:
        def fails(path: str) -> None:
            raise SiteError(0, 'offline')

        self.answer = fails
        self.store.set(key='nade_mine', account='Ana', server=HERE.site)
        self.assertEqual(self.account(HERE).key, 'nade_mine')
        self.assertIsNone(self.account(OURS).key)
        self.assertEqual({site for site, *_ in self.asked}, {HERE.site})

    def connect(self, meanwhile) -> account.Account:
        def answer(path: str) -> object:
            if path.endswith('/claim'):
                meanwhile(mine)
                return {'key': 'nade_new', 'account': {'name': 'Ana'}}
            return {'device': 'd', 'code': 'K7QX', 'url': 'http://localhost:3100/link/anki?code=K7QX', 'expiresIn': 60, 'every': 0}

        self.answer = answer
        mine = self.account(HERE)
        mine.connect()
        return mine

    def test_a_new_key_is_kept_with_its_server_and_the_page_of_its_settings(self) -> None:
        mine = self.connect(lambda _: None)
        self.assertEqual((mine.key, mine.site().site), ('nade_new', HERE.site))
        self.assertEqual(self.store.get('page'), 'http://localhost:3100/link/anki')
        self.assertEqual(self.asked[-1], ('linked',))

    def test_one_that_comes_after_the_change_is_given_back(self) -> None:
        mine = self.connect(lambda mine: mine.move(OURS))
        self.assertIsNone(mine.key)
        self.assertNotIn(('linked',), self.asked)
        self.assertEqual({site for site, *_ in self.asked}, {HERE.site})
