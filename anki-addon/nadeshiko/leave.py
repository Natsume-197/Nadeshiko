"""
When the reader deletes the add-on. Anki only takes away its folder, and only its own window for add-ons tells about it.

What stays is the reader's: the notes and their files. A disabled add-on is not running, so it cannot do this.
"""

from __future__ import annotations

import shutil
from collections.abc import Callable
from functools import partial
from pathlib import Path

from aqt import gui_hooks, mw

from .account import giver
from .client import Client
from .deck import FOLDER as COPY
from .jobs import aside
from .journal import FOLDER as JOURNAL
from .store import ACCOUNT, PROGRESS, SENT, Store, of_everybody


def clean_when_deleted(agent: str, open_stores: Callable[[], list[Store]]) -> None:
    """`open_stores`: the ones in use, which would write their files again."""

    def deleting(_dialog: object, addons: list[str]) -> None:
        if mw.addonManager.addonFromModule(__name__) not in addons:
            return
        for store in of_everybody(ACCOUNT, SENT, PROGRESS):
            if key := store.get('key'):
                # Without network the key stays good: the reader still sees this Anki on the site, and can remove it there.
                aside(partial(Client(giver(store), agent, key).ask, 'DELETE', '/v1/addon/link'), lambda _: None, lambda error: None)
            store.delete()
        for store in open_stores():
            store.delete()
        for folder in (JOURNAL, COPY):
            for left in Path(mw.pm.base).glob(f'*/{folder}'):
                shutil.rmtree(left, ignore_errors=True)
        shutil.rmtree(mw.addonManager.logs_folder(__name__), ignore_errors=True)

    gui_hooks.addons_dialog_will_delete_addons.append(deleting)
