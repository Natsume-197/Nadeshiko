"""
What the reader chooses of how Nadeshiko looks in Anki. It is of this computer, for all its profiles, so Anki keeps it with
the add-on. What Nadeshiko does with their cards and words is chosen on the site.

Anki shows them too, as text, in Tools → Add-ons → Nadeshiko → Config, where anybody can write anything.
"""

from __future__ import annotations

from aqt import mw

TOOLBAR = 'toolbar'
"""Our name among the links at the top of Anki."""


def is_on(name: str) -> bool:
    return (mw.addonManager.getConfig(__name__) or {}).get(name) is not False


def turn(name: str, on: bool) -> None:
    """Only what they have chosen is written down, so that the rest goes on being what each version brings."""
    manager = mw.addonManager
    theirs = manager.addonMeta(manager.addonFromModule(__name__)).get('config') or {}
    manager.writeConfig(__name__, theirs | {name: on})
