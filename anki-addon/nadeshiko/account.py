"""
The link between an Anki profile and an account: the reader compares a code in the browser, and the site gives a key.

One `Account` for each opening of a profile. Its methods are for the main thread; what waits for the site goes aside.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable, Mapping
from functools import partial
from typing import Any

from aqt import mw
from aqt.utils import openLink

from .client import Client, SiteError
from .jobs import aside
from .server import OURS, Server
from .store import Store
from .texts import problem, say


def giver(store: Store) -> str:
    """The server that gave the key."""
    return store.get('server', OURS.site)


class Account:
    def __init__(
        self,
        store: Store,
        server: Server,
        agent: str,
        about: Mapping[str, str],
        linked: Callable[[], None],
        forgotten: Callable[[], None] = lambda: None,
    ) -> None:
        """
        `about`: what the reader will see on the site of this Anki. `linked` is called with a new key in the store, and
        `forgotten` once there is none.
        """
        self.server = server
        self._store, self._agent, self._about, self._linked, self._forgotten = store, agent, about, linked, forgotten
        self._link: threading.Event | None = None
        self.code = ''
        self.problem = ''
        """What to tell the reader about why there is no link, if there is something."""
        self.move(server)

    @property
    def key(self) -> str | None:
        return self._store.get('key')

    @property
    def name(self) -> str:
        return self._store.get('account', '')

    @property
    def linking(self) -> bool:
        return bool(self._link)

    def site(self) -> Client:
        """The key is only for the one that gave it."""
        return Client(giver(self._store), self._agent, self.key)

    def move(self, server: Server) -> None:
        """Another one takes the place of the one before, which is told that its key is over."""
        if server.site != self.server.site:
            self.cancel()
            self.problem = ''
        self.server = server
        if self.key and giver(self._store) != server.site:
            # Without network the key stays good there, as when the add-on is deleted.
            aside(partial(self.site().ask, 'DELETE', '/v1/addon/link'), lambda _: None, lambda error: None)
            self.forget()

    def connect(self) -> None:
        """Goes on until the reader answers in the browser, whatever is done with our window meanwhile."""
        if self._link:
            return
        off = self._link = threading.Event()
        self.problem = ''
        aside(partial(self._wait_for_yes, off), partial(self._answered, off), lambda error: self._answered(off, problem(error)))

    def cancel(self) -> None:
        """Also when the profile closes."""
        if self._link:
            self._link.set()
            self._link, self.code = None, ''

    def open_page(self) -> None:
        openLink(self._url)

    def disconnect(self) -> None:
        """Without the site it would leave a good key behind, so then nothing changes."""
        self.problem = ''
        aside(lambda: self.site().ask('DELETE', '/v1/addon/link'), lambda _: self.forget(), self._not_disconnected)

    def forget(self, why: str = '') -> None:
        self._store.set(key=None, account=None, server=None, page=None, last=None, deck=None)
        self.problem = why
        self._forgotten()

    def _wait_for_yes(self, off: threading.Event) -> str:
        """What to tell the reader when they did not say yes."""
        server = self.server.site
        site = Client(server, self._agent)
        asked = site.ask('POST', '/v1/addon/link', {'about': dict(self._about)})
        mw.taskman.run_on_main(partial(self._show, off, asked))
        until = time.monotonic() + asked['expiresIn']
        while not off.wait(asked['every']):
            if time.monotonic() > until:
                return say('expired')
            try:
                answer = site.ask('POST', '/v1/addon/link/claim', {'device': asked['device']})
            except SiteError as error:
                if error.status == 410:
                    return say('refused' if (error.answer or {}).get('status') == 'refused' else 'expired')
                if error.status and error.status != 429 and error.status < 500:
                    raise
                continue  # a moment without network is not an answer
            if 'key' in answer:
                # It is given only once: kept before anything else, even if it was called off just now.
                page = asked['url'].partition('?')[0]  # where the settings are too
                self._store.set(key=answer['key'], account=answer['account']['name'], server=server, page=page)
                return ''
        return ''

    def _show(self, off: threading.Event, asked: Mapping[str, Any]) -> None:
        if self._link is off:
            self.code, self._url = asked['code'], asked['url']
            self.open_page()

    def _answered(self, off: threading.Event, why: str) -> None:
        if self._link is off:
            self._link, self.code, self.problem = None, '', why
        self.move(self.server)  # its yes can come after they have changed it
        if self.key:
            self._linked()

    def _not_disconnected(self, error: Exception) -> None:
        if isinstance(error, SiteError) and error.status == 401:
            self.forget()
        else:
            self.problem = problem(error)
