"""The names of the reader's decks, note types and fields, for the site to offer them where it asks. Nothing else of them."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping

from .cards import collection_names
from .client import Client
from .jobs import Anki
from .store import Store


def send_names(anki: Anki, site: Client, sent: Store, about: Mapping[str, str]) -> None:
    """Only when something in them has changed. `about` travels with them: the site shows it next to this Anki."""
    names = anki.read(collection_names) | {'about': dict(about)}
    digest = hashlib.sha256(json.dumps(names).encode()).hexdigest()
    if digest != sent.get('names'):
        site.ask('PUT', '/v1/addon/collection', names)
        sent.set(names=digest)
