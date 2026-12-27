"""
What the reader chooses of how Nadeshiko looks in Anki. It is of this computer, for all its profiles, so Anki keeps it with
the add-on. What Nadeshiko does with their cards and words is chosen on the site.

Anki shows them too, as text, in Tools → Add-ons → Nadeshiko → Config, where anybody can write anything.
"""

from __future__ import annotations

from aqt import mw

TOOLBAR = 'toolbar'
"""Our name among the links at the top of Anki."""
PROGRESS, UNFOLDED = 'progress', 'progressUnfolded'
"""The progress under the decks, and whether all of it is seen or only its first line."""
CHOICES = {
    'progressFrom': ('auto', 'decks', 'watching', 'pinned'),
    'progressOrder': ('words', 'title'),
    'progressRows': (3, 5, 10, 0),
}
"""Of what the panel shows, the usual one first: `auto` leaves it to the site, and no rows are all of them."""


def is_on(name: str) -> bool:
    return (mw.addonManager.getConfig(__name__) or {}).get(name) is not False


def chosen(name: str) -> str | int:
    theirs = (mw.addonManager.getConfig(__name__) or {}).get(name)
    return next((each for each in CHOICES[name] if each == theirs), CHOICES[name][0])


def choose(name: str, value: bool | str | int) -> None:
    """Only what they have chosen is written down, so that the rest goes on being what each version brings."""
    manager = mw.addonManager
    theirs = manager.addonMeta(manager.addonFromModule(__name__)).get('config') or {}
    manager.writeConfig(__name__, theirs | {name: value})
