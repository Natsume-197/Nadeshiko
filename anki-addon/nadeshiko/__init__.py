"""Nadeshiko in Anki: https://nadeshiko.co. See `addon.py`."""

from aqt import mw

# Someone can have it twice, from a file and from AnkiWeb. One of them is enough: two would send everything twice.
if mw and not hasattr(mw, 'nadeshiko'):
    from . import addon

    mw.nadeshiko = addon
