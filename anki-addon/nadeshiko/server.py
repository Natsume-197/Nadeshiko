"""
Which Nadeshiko this Anki talks to. For everybody it is the real one. A developer with a copy of the site puts its address
in Anki's own window for that: Tools → Add-ons → Nadeshiko Sync → Config.

A key goes only to the server that gave it: `Account` keeps both together.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from typing import NamedTuple

from aqt import mw

from .texts import say

# The key goes with everything that is asked, so it never travels in the open: http is only for this same computer.
FINE = re.compile(r'https://[^\s/?#@]+|http://(localhost|127\.0\.0\.1)(:\d{1,5})?')


class Server(NamedTuple):
    site: str
    """Its API."""
    files: str
    """Where its pictures and sounds are."""


OURS = Server('https://api.nadeshiko.co', 'https://cdn.nadeshiko.co')


def server() -> Server:
    """The one that is set now. What cannot be an address counts as nothing: `config.schema.json` tells them so."""
    config = mw.addonManager.getConfig(__name__) or {}
    return Server(_address(config.get('server'), OURS.site), _address(config.get('files'), OURS.files))


def when_it_changes(tell: Callable[[], None]) -> None:
    mw.addonManager.set_config_help_action(__name__, lambda: say('config'))
    mw.addonManager.setConfigUpdatedAction(__name__, lambda _: tell())


def _address(written: object, usual: str) -> str:
    address = written.strip().rstrip('/') if isinstance(written, str) else ''
    return address if FINE.fullmatch(address) else usual
