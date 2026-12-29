"""
A card as Anki's reviewer shows it, in pieces that can be shown somewhere else: the HTML of its two sides, its style, and
the sounds that each one plays.
"""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any

from anki.cards import Card
from anki.collection import Collection
from anki.sound import SoundOrVideoTag

TYPED = re.compile(r'\[\[type:(.+?)\]\]')
LINE = '<hr id=answer>'


def draw(col: Collection, card_id: int) -> tuple[dict[str, Any], str]:
    """The card as it is sent, and its style."""
    card = col.get_card(card_id)
    drawn = card.render_output()
    front, back = (col.media.escape_media_filenames(side) for side in (drawn.question_text, drawn.answer_text))
    front, back = _typed(col, card, front, back)
    style = _digest(drawn.css)
    looks = {
        'front': front,
        'back': back,
        'bodyClass': f'card card{card.ord + 1}',
        'sounds': {'front': _sounds(drawn.question_av_tags), 'back': _sounds(drawn.answer_av_tags)},
        'style': style,
    }
    return {'id': card.id, 'note': card.nid, 'hash': _digest(json.dumps(looks))} | looks, drawn.css


def _digest(text: str) -> str:
    return hashlib.sha1(text.encode()).hexdigest()


def _sounds(tags: list[Any]) -> list[str | None]:
    """None is something for a voice of the computer to read."""
    return [tag.filename if isinstance(tag, SoundOrVideoTag) else None for tag in tags]


def _typed(col: Collection, card: Card, front: str, back: str) -> tuple[str, str]:
    """
    What `aqt.reviewer` does for a card where the answer is typed, when nothing was: the answer to compare with is in the
    back. The front keeps its mark, which is where the box goes.
    """
    asked = TYPED.search(front)
    if not asked:
        return front, TYPED.sub('', back)
    *how, name = asked[1].split(':')
    field = next((each for each in card.note_type()['flds'] if each['name'] == name), None)
    right = card.note()[name] if field else None
    if right and 'cloze' in how:
        right = col.extract_cloze_for_typing(right, card.ord + 1) or None
    if not right:
        # The field is empty, or Anki says what is wrong with the template.
        wrong = col.tr.studying_please_run_toolsempty_cards() if 'cloze' in how else col.tr.studying_type_answer_unknown_field(val=name)
        return TYPED.sub(lambda _: '' if right == '' else wrong, front), TYPED.sub('', back)
    shown = col.compare_answer(right, '', 'nc' not in how)
    shown = f'<div style="font-family: \'{field["font"]}\'; font-size: {field["size"]}px">{shown}</div>'
    if LINE in back and TYPED.search(back):
        back, shown = back.replace(LINE, ''), LINE + shown
    return front, TYPED.sub(lambda _: shown, back)
