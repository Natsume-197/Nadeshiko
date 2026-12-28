"""
Scenes saved on another device, as notes. Each comes ready-made from the site: deck, note type, fields, tags and files.

`receive` can be cut anywhere and repeated: a note carries its delivery's number in its GUID, and one that is already
here is only confirmed again.
"""

from __future__ import annotations

import base64
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from anki.collection import Collection, OpChanges, SearchNode
from anki.decks import DeckId
from anki.notes import Note, NoteFieldsCheckResult

from .change import keep_files
from .client import SLOWEST_PIECE, Client, SiteError
from .jobs import Anki
from .waiting import HELD

Files = Mapping[str, bytes]
Result = dict[str, Any]
"""`{id, noteId, error}`. Errors: 'files', 'deck', 'type', 'empty', 'duplicate' (`noteId` is the one there was), 'cloze'."""


@dataclass
class Added:
    changes: OpChanges
    results: list[Result]
    new: int


def receive(anki: Anki, site: Client, get: Callable[[str], bytes], label: str) -> int:
    """Brings what waits, and returns how many notes are new. `get(url)` brings a file; `label` is for Anki's undo."""
    new, late = 0, None
    for _ in range(10):  # the site keeps 200 at most, and gives them by twenties
        # What is taken is ours for a while, so nothing is taken that could not be written at once. It can be megabytes:
        # a sound that the reader has changed comes inside.
        if anki.reviewing or not (taken := site.ask('POST', '/v1/addon/notes/claim', {}, SLOWEST_PIECE)['notes']):
            break
        ready, results, at = [], [], time.time()
        for each in taken:
            try:
                files = {file['name']: content(file, get) for file in each['note']['media']}
            except SiteError as error:
                if error.status in (404, 410):
                    results.append(_result(each['id'], error='files'))
                    continue
                # A later round takes it again. It is not the site that fails: the other notes, the words and the reviews go.
                late = SiteError(502, f'a file did not come: {error}')
                if not error.status:
                    raise late from None  # no network: the other files would not come either
            else:
                ready.append((each['id'], each['note'], files))
        if ready:
            # It may have waited for hours until the reader stopped reviewing. The site offers them again.
            added = anki.change(lambda col: add(col, ready if 0 <= time.time() - at <= HELD else [], label))
            results += added.results
            new += added.new
        site.ask('POST', '/v1/addon/notes/done', {'results': results})
    if late:
        raise late
    return new


def add(col: Collection, notes: Sequence[tuple[str, Mapping[str, Any], Files]], label: str) -> Added:
    """The new ones are one step of Anki's undo. One by one, so that two of the same word see each other."""
    results: list[Result] = []
    changes, undo, new = OpChanges(), None, 0
    for delivery, asked, files in notes:
        note, result = _prepare(col, delivery, asked)
        if note:
            if undo is None:
                undo = col.add_custom_undo_entry(label)
            _write(col, note, asked['deck'], files)
            changes = col.merge_undo_entries(undo)  # each time: Anki only keeps the last 30 steps
            result = _result(delivery, note.id)
            new += 1
        results.append(result)
    return Added(changes, results, new)


def _prepare(col: Collection, delivery: str, asked: Mapping[str, Any]) -> tuple[Note | None, Result]:
    """The note to add, or what to tell the site instead."""
    guid = f'nadeshiko-{delivery}'
    if known := col.db.scalar('select id from notes where guid = ?', guid):
        return None, _result(delivery, known)
    if not (kind := col.models.by_name(asked['model'])):
        return None, _result(delivery, error='type')
    if _filtered(col, asked['deck']):
        return None, _result(delivery, error='deck')
    note = col.new_note(kind)
    note.guid = guid
    note.tags = list(asked['tags'])
    for name, value in asked['fields'].items():
        if name in note:
            note[name] = value
    state = note.fields_check()
    if state == NoteFieldsCheckResult.EMPTY:
        return None, _result(delivery, error='empty')
    if state == NoteFieldsCheckResult.DUPLICATE:
        return None, _result(delivery, _same(col, note), error='duplicate')
    if state != NoteFieldsCheckResult.NORMAL:
        return None, _result(delivery, error='cloze')
    return note, {}


def _filtered(col: Collection, deck: str) -> bool:
    """Or inside one that is, where Anki makes no decks."""
    parts = deck.split('::')
    found = (col.decks.by_name('::'.join(parts[:n])) for n in range(1, len(parts) + 1))
    return any(each and each['dyn'] for each in found)


def _write(col: Collection, note: Note, deck: str, files: Files) -> None:
    for name, value in keep_files(col, dict(note.items()), files).items():
        note[name] = value
    # A deck deleted or renamed since is made again: better a deck too many than a scene lost.
    col.add_note(note, col.decks.id_for_name(deck) or DeckId(col.decks.add_normal_deck_with_name(deck).id))


def _same(col: Collection, note: Note) -> int | None:
    """The one that Anki's own window for adding would show as its duplicate."""
    dupe = SearchNode.Dupe(notetype_id=note.mid, first_field=note.fields[0])
    return next(iter(col.find_notes(col.build_search_string(SearchNode(dupe=dupe)))), None)


def content(file: Mapping[str, str], get: Callable[[str], bytes]) -> bytes:
    return base64.b64decode(file['data']) if 'data' in file else get(file['url'])


def _result(delivery: str, note_id: int | None = None, error: str | None = None) -> Result:
    return {'id': delivery, 'noteId': note_id, 'error': error}
