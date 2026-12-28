"""
Turning FSRS on, without which the site can't work out the dates of a deck. Readers say yes to it there, when they choose
the deck. It is one setting for the whole collection, and no date moves: only what each card remembers is worked out.
"""

from __future__ import annotations

from anki.collection import Collection, OpChanges
from anki.deck_config_pb2 import UpdateDeckConfigsRequest


def turn_on(deck: int, col: Collection) -> OpChanges:
    """What the options of a deck do when they are saved, with only this changed. Ctrl+Z takes it back."""
    now = col.decks.get_deck_configs_for_update(deck)
    options = next(each.config for each in now.all_config if each.config.id == now.current_deck.config_id)
    request = UpdateDeckConfigsRequest(target_deck_id=deck, configs=[options], limits=now.current_deck.limits)
    # All that is sent is saved, also what is not said here. Each version of Anki has some of its own.
    for name, field in request.DESCRIPTOR.fields_by_name.items():
        if name in now.DESCRIPTOR.fields_by_name and not field.message_type:
            setattr(request, name, getattr(now, name))
    request.fsrs = True
    return col.decks.update_deck_configs(request)
