"""
The words that the reader studies on the site, in a deck of their own here. Each comes once, as a note with its files, its
dates and its whole history; and later, the answers that they give there.

It can be cut anywhere and repeated. A note is known by its GUID, which has the word: also one that came in a file of the
site before. It goes on where the reader has it, with the changes that they have made to it.
"""

from __future__ import annotations

import time
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any

from anki.cards import Card
from anki.collection import Collection, OpChanges
from anki.decks import DeckId

from .answers import DAY, IN_STEPS, IN_STEPS_OF_DAYS, NEW, RELEARNING, REVIEW, SUSPENDED, Answer, answer_of, set_memory
from .change import keep_files
from .client import SLOWEST_PIECE, Client, SiteError
from .jobs import Anki
from .notes import Files, content
from .waiting import HELD, Waiting

AT_ONCE = 6
"""Files that come at the same time."""
SITTING = 3 * 60
"""Seconds of one round. There can be thousands of words, and the rest of the work waits meanwhile."""
EASE = 2500
"""The one that Anki begins with, for a reader who does not use FSRS."""


@dataclass
class Brought:
    """`changes` is for Anki, and `new` how many notes there are."""

    changes: OpChanges = field(default_factory=OpChanges)
    new: int = 0
    results: list[dict[str, Any]] = field(default_factory=list)


def bring(anki: Anki, site: Client, get: Callable[[str], bytes], waiting: Waiting) -> tuple[int, float | None]:
    """How many words are new here, and in how many seconds there can be more. `get(url)` brings a file."""
    came, until = 0, time.monotonic() + SITTING
    while not anki.reviewing and not anki.closed:
        if time.monotonic() > until:
            return came, 5
        at = time.time()
        given = site.ask('POST', '/v1/addon/own/claim', {}, SLOWEST_PIECE)
        if not given['cards']:
            return came, given['wait']
        ready, late = _with_files(given['cards'], get)
        # It may have waited for hours until the reader stopped reviewing. The site offers them again.
        brought = anki.change(lambda col: put(col, given, ready if 0 <= time.time() - at <= HELD else [], waiting))
        came += brought.new
        if brought.results:
            site.insist('POST', '/v1/addon/own/done', {'results': brought.results})
        if late:
            # The site offers those again in ten minutes. It is not the site that fails.
            raise SiteError(502, f'a file did not come: {late}')
        if len(brought.results) < len(given['cards']):
            break  # answers for tomorrow
    return came, None


def _with_files(cards: Sequence[Mapping[str, Any]], get: Callable[[str], bytes]) -> tuple[list[tuple[Mapping[str, Any], Files]], str]:
    """Each with its files. A file that does not exist any more stays out; a card whose files fail today, too, and says why."""
    wanted = {file['name']: file for card in cards if card['note'] for file in card['note']['media']}
    failed: dict[str, SiteError] = {}

    def one(file: Mapping[str, str]) -> bytes | None:
        try:
            return content(file, get)
        except SiteError as error:
            if error.status not in (404, 410):
                failed[file['name']] = error
            return None

    with ThreadPoolExecutor(AT_ONCE) as pool:
        files = dict(zip(wanted, pool.map(one, wanted.values())))
    ready = []
    for card in cards:
        names = [file['name'] for file in card['note']['media']] if card['note'] else []
        if not any(name in failed for name in names):
            ready.append((card, {name: files[name] for name in names if files[name] is not None}))
    return ready, str(next(iter(failed.values()), ''))


def put(col: Collection, given: Mapping[str, Any], cards: Sequence[tuple[Mapping[str, Any], Files]], waiting: Waiting) -> Brought:
    """Inside an operation of Anki's. The new ones all at once or none; and then the answers for the ones that are here."""
    done, there, new = Brought(), {}, []
    for card, files in cards:
        if found := col.db.scalar('select c.id from cards c join notes n on n.id = c.nid where n.guid = ? order by c.ord', card['guid']):
            there[card['id']] = found
        elif card['note']:
            new.append((card, files))
        else:
            done.results.append({'id': card['id'], 'gone': True})
    if new:
        waiting.back_up(col)
        kind = _kind(col, given['type'])
        deck = col.decks.id_for_name(given['deck']) or DeckId(col.decks.add_normal_deck_with_name(given['deck']).id)

        def everything() -> None:
            for card, files in new:
                _add(col, kind, deck, card, files, given['tag'])

        # The history has no other way in than SQL, which leaves nothing to undo: deleting the deck does it.
        col.db.transact(everything)
        done.new = len(new)
        done.results += [{'id': card['id']} for card, _ in new]
        done.changes = _all_changes()
    if there:
        _answers(col, given['tag'], [(card, there[card['id']]) for card, _ in cards if card['id'] in there], waiting, done)
    return done


def _answers(
    col: Collection, tag: str, cards: Sequence[tuple[Mapping[str, Any], int]], waiting: Waiting, done: Brought
) -> None:
    """The ones that are not here, with the way back that any answer given on the site has."""
    # Those that came in a file do not have it, and by it the site hears what is answered here.
    notes = [col.get_card(number).nid for card, number in cards if card['note']]
    if notes:
        col.tags.bulk_add(notes, tag)
        done.changes = _all_changes()
    answers: list[Answer] = [answer_of(one | {'card': number}) for card, number in cards for one in card['answers']]
    written = waiting.into(col, answers)
    if written.new:
        done.changes = _all_changes()
    left = {answer.card for answer in written.left}
    done.results += [{'id': card['id']} for card, number in cards if number not in left]


def _all_changes() -> OpChanges:
    return OpChanges(card=True, note=True, deck=True, tag=True, notetype=True, browser_table=True, browser_sidebar=True, study_queues=True)


def _kind(col: Collection, asked: Mapping[str, Any]) -> Any:
    """Ours, as the reader has it now if it is here: they can have changed how it looks."""
    kinds, fields = col.models, set(asked['fields'])
    same = [kinds.get(asked['id']), kinds.by_name(asked['name'])]
    if found := next((kind for kind in same if kind and fields <= set(kinds.field_names(kind))), None):
        return found
    kind = kinds.new(asked['name'])
    for name in asked['fields']:
        kinds.add_field(kind, kinds.new_field(name))
    template = kinds.new_template('Card 1')
    template['qfmt'], template['afmt'], kind['css'] = asked['front'], asked['back'], asked['css']
    kinds.add_template(kind, template)
    return kinds.get(kinds.add_dict(kind).id)


def _add(col: Collection, kind: Any, deck: DeckId, given: Mapping[str, Any], files: Files, tag: str) -> None:
    asked = given['note']
    note = col.new_note(kind)
    note.guid, note.tags = given['guid'], [*asked['tags'], tag]
    for name, value in keep_files(col, asked['fields'], files).items():
        if name in note:
            note[name] = value
    col.add_note(note, deck)
    card = col.get_card(col.card_ids_of_note(note.id)[0])
    last = _write_history(col, card.id, asked['log'])
    if asked['type'] != NEW:
        _place(col, card, asked)
        if last and hasattr(card, 'last_review_time'):
            card.last_review_time = last // 1000
        col.update_card(card)
        set_memory(col, card)  # once the card is there: without enough history, Anki takes it from the interval
    if asked['suspended']:
        card.queue = SUSPENDED
    col.update_card(card)


def _write_history(col: Collection, card: int, log: Sequence[Sequence[int]]) -> int:
    """Row by row as it was, and returns when the last answer was. A number that is taken goes to the next free one."""
    last = 0
    for at, ease, interval, before, factor, ms, kind in log:
        last = max(last, at if ease else 0)
        while col.db.scalar('select 1 from revlog where id = ?', at):
            at += 1
        col.db.execute('insert into revlog values (?, ?, -1, ?, ?, ?, ?, ?, ?)', at, card, ease, interval, before, factor, ms, kind)
    return last


def _place(col: Collection, card: Card, asked: Mapping[str, Any]) -> None:
    """When it comes back, by this collection's own count of days."""
    today, cutoff = col.sched.today, col.sched.day_cutoff
    card.type, card.reps, card.lapses, card.left = asked['type'], asked['reps'], asked['lapses'], asked['left']
    if card.type == REVIEW:
        now = (datetime.fromtimestamp(cutoff - 1) - timedelta(hours=col.get_config('rollover', 4))).date()
        card.queue, card.due = REVIEW, max(0, today + (date.fromisoformat(asked['day']) - now).days)
    elif (due := asked['dueAt'] // 1000) < cutoff:
        card.queue, card.due = IN_STEPS, due
    else:
        card.queue, card.due = IN_STEPS_OF_DAYS, today + (due - cutoff) // DAY + 1
    if card.type in (REVIEW, RELEARNING):
        card.ivl, card.factor = max(1, asked['interval']), EASE
