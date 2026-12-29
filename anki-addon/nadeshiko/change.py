"""
Puts another scene in a note, and puts back the one it had. Runs where the collection may be used: in a CollectionOp.

`swap` returns the changes for Anki and what is needed to go back, now or in a month, whatever happened to Anki's undo.
Both raise Told when it can't be: 'gone' (no such note), 'fields' (nothing in it to change), 'edited' (someone changed it
since).
"""

from __future__ import annotations

import hashlib
import html
import json
import re
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from anki.collection import Collection, OpChanges
from anki.errors import NotFoundError
from anki.notes import Note, NoteId

from .texts import Told

# The site's own lists, in packages/nadeshiko-shared: a field with a word's placeholder in it is never touched.
SCENE = r'\{(sentence-jp|content_jp_highlight|sentence-furigana|sentence-es|sentence-en|sentence-audio|sentence-info|image)\}'
WORD = r'\{(definition|definition:[^}]+|definition-first|word(-[a-z]+)*)\}'


@dataclass
class Changed:
    changes: OpChanges
    entry: dict[str, Any]
    """For the list of scenes changed. Plain values, for a JSON file."""


def scene_fields(profile: Sequence[Mapping[str, str]], note: Note) -> list[tuple[str, str]]:
    """(field, template) of the profile's fields that a scene fills and this note has."""
    return [
        (each['key'], each['value'])
        for each in profile
        if each['key'] in note and re.search(SCENE, each['value']) and not re.search(WORD, each['value'])
    ]


def swap(
    col: Collection,
    note_id: int,
    profile: Sequence[Mapping[str, str]],
    values: Mapping[str, str],
    files: Mapping[str, bytes],
    label: str,
) -> Changed:
    """`values`: HTML by placeholder. `files`: the pictures and sounds it names. `label`: what Anki's undo will say."""
    note = _note(col, note_id)
    fields = scene_fields(profile, note)
    values = keep_files(col, values, files)
    after = {}
    for name, template in fields:
        if any(match[1] in values for match in re.finditer(SCENE, template)):
            after[name] = re.sub(SCENE, lambda match: values.get(match[1], ''), template)
    if not after:
        raise Told('fields')
    return _write(col, note, after, label)


def put_back(col: Collection, entry: Mapping[str, Any], label: str) -> Changed:
    """Only if the fields are still as `swap` left them. The entry it returns undoes this one."""
    note = _note(col, entry['note'])
    if any(name not in note for name in entry['before']):
        raise Told('fields')
    if _digest({name: note[name] for name in entry['before']}) != entry['after']:
        raise Told('edited')
    return _write(col, note, entry['before'], label)


def keep_files(col: Collection, values: Mapping[str, str], files: Mapping[str, bytes]) -> dict[str, str]:
    """Writes the files, and returns the values with the names they got: a taken one with other content gets a new one."""
    renamed = {name: col.media.write_data(name, data) for name, data in files.items()}
    result = dict(values)
    for name, actual in renamed.items():
        if name != actual:
            for key, value in result.items():
                result[key] = value.replace(html.escape(name), html.escape(actual))
    return result


def _note(col: Collection, note_id: int) -> Note:
    try:
        return col.get_note(NoteId(note_id))
    except NotFoundError:
        raise Told('gone') from None


def _write(col: Collection, note: Note, after: Mapping[str, str], label: str) -> Changed:
    before = {name: note[name] for name in after}
    for name, value in after.items():
        note[name] = value
    undo = col.add_custom_undo_entry(label)
    col.update_note(note)
    changes = col.merge_undo_entries(undo)
    # Read again: Anki tidies what it stores, and it is the stored text that has to match one day.
    stored = col.get_note(note.id)
    entry = {
        'note': note.id,
        'before': before,
        'after': _digest({name: stored[name] for name in after}),
        'at': int(time.time()),
    }
    return Changed(changes, entry)


def _digest(fields: Mapping[str, str]) -> str:
    return hashlib.sha256(json.dumps(sorted(fields.items())).encode()).hexdigest()
