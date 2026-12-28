"""
Sending the site a deck that the reader reviews there too, as Anki has it now: its cards of the next days, already
drawn, with their files, and then the list of all of them. Only what the site does not have, and only when something has
changed.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import shutil
import time
from collections.abc import Collection as Some
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from functools import partial
from pathlib import Path
from typing import Any

from anki.collection import Collection
from anki.errors import AnkiException
from anki.utils import ids2str

from .answers import DAY
from .cards import Query
from .client import Client, SiteError
from .days import DAYS, Copy, cards_of, snapshot
from .drawing import draw
from .files import Media, send_files
from .fsrs import turn_on
from .jobs import Anki, Closed
from .listing import history, send_listing, words_of
from .log import send_log
from .store import Store

FOLDER = 'nadeshiko-copy'
MOST_CARDS = 20_000
PIECE = 4_000_000
"""Bytes of JSON in a request."""
SITTING = 5 * 60
"""Seconds for the files that nobody waits for: meanwhile no other round begins, nor the next deck."""
SETTINGS = 'fsrs', 'fsrsShortTermWithStepsEnabled', 'rollover', 'newCardsIgnoreReviewLimit', 'applyAllParentLimits', 'loadBalancerEnabled'
"""Of the whole collection, what changes the days of a deck."""


@dataclass
class Look:
    """Of a card that is already drawn, all but the drawing."""

    of: tuple
    hash: str
    style: str
    names: list[str]


class Decks:
    """All of them, for one opening of a profile."""

    def __init__(self, sent: Store, profile: Path) -> None:
        shutil.rmtree(profile / FOLDER, ignore_errors=True)  # Anki went off while it was used
        self._sent, self._profile = sent, profile
        self._decks: dict[int, Deck] = {}

    def of(self, number: int) -> Deck:
        """The one with that number on the site."""
        return self._decks.setdefault(number, Deck(self._sent, self._profile, number))  # the window asks in another thread

    def keep(self, numbers: Some[int]) -> None:
        """The others are no longer there."""
        self._decks = {number: deck for number, deck in self._decks.items() if number in numbers}
        told = self._sent.get('decks', {})
        if left := told.keys() - {str(number) for number in numbers}:
            self._sent.set(decks={number: what for number, what in told.items() if number not in left})


class Deck:
    """One of them. `number` is the one that it has on the site."""

    def __init__(self, sent: Store, profile: Path, number: int) -> None:
        # Each its own: the last round of the opening before this one may still be on its way out.
        self._sent, self._number, self._copy = sent, number, Copy(profile / FOLDER / str(time.time_ns()))
        self._looks: dict[int, Look] = {}
        self.status = ''
        """How the site has it, after `send`."""
        self._refused = False
        self.share: float | None = None
        """How much of it has gone, from 0 to 1, while it goes."""

    @property
    def told(self) -> dict[str, Any]:
        """What the site has of it, or why it does not have it."""
        return self._sent.get('decks', {}).get(str(self._number), {})

    def _tell(self, **told: Any) -> None:
        self._sent.set(decks=self._sent.get('decks', {}) | {str(self._number): told})

    def send(
        self,
        anki: Anki,
        site: Client,
        deck: Mapping[str, Any],
        words: Query | None,
        up_to_date: bool,
        on_hold: bool = False,
        others: Sequence[int] = (),
        hurry: bool = False,
    ) -> bool:
        """
        Whether there are files left, for the next round. `words` says in which field the word is, if the reader has.
        `on_hold`: for now the site gives no answers to anybody. `others` are the numbers in Anki of the other decks that
        are there. `hurry`: the reader waits for one of them.
        """
        self.status = deck['status']
        if self.status == 'paused' or anki.reviewing:
            return False
        told = self.told
        query = {name: words and words[name] for name in ('wordField', 'readingField')}
        try:
            look = partial(self._look, deck, query, told, up_to_date, on_hold and deck['answers'] > 0, others)
            found = anki.read(look)
            if found and found.get('blocked') == 'fsrs' and deck['turnOnFsrs']:
                with contextlib.suppress(AnkiException):  # then the site tells the reader how to do it
                    anki.change(partial(turn_on, found['number']))
                    found = anki.read(look)
            if found and 'mark' in found:
                self.share = 0
                # Once a day all of it goes, whatever the site has.
                listed = told.get('list', []) if deck['status'] == 'ready' and told.get('day') == found['day'] else []
                left = self._send(anki, site, deck['id'], query, found, listed, 0 if hurry else SITTING)
                self._refused = False
                return left
        except SiteError as error:
            if error.status != 400:
                raise
            # Another computer of theirs can have sent its deck in the middle, and then the next round settles it.
            again, self._refused = self._refused, True
            if again:
                self._remember(found, again=time.time() + DAY)  # it would do the same work for nothing in each round
                if self.status != 'blocked':
                    raise
        finally:
            self.share = None
            self._copy.delete()
        if found and 'blocked' in found:
            self.status = 'blocked'  # for this Anki: the site may have it from another one
            if told.get('blocked') != found['blocked'] or deck['status'] == 'asked':
                site.ask('PUT', '/v1/addon/deck', {'deck': deck['id'], 'blocked': found['blocked']})
                self._tell(blocked=found['blocked'])
        return False

    def _look(
        self,
        deck: Mapping[str, Any],
        query: Query,
        told: Mapping[str, Any],
        up_to_date: bool,
        lacks_answers: bool,
        others: Sequence[int],
        col: Collection,
    ) -> dict[str, Any] | None:
        """What there is to tell the site, if there is something, with the copy already made."""
        number = deck['ankiId'] or col.decks.id_for_name(deck['name'])
        if blocked := _blocked(col, number, others):
            return {'number': number, 'blocked': blocked}
        found = {'number': number, 'mark': _mark(col, number, query), 'day': col.sched.today}
        folder = _changed(col.media.dir())
        same = told.get('mark') == found['mark'] and told.get('lacks', folder) == folder and time.time() < told.get('again', 1 << 62)
        # An Anki that has been open for days without a sync does not know better than the site what there is for today. Nor
        # does one that is not given the answers that wait there, while the days that it sent last reach today.
        # Another Anki of theirs, without the deck, may have said that it cannot be had. Or the site did not take it from here.
        settled = deck['status'] == 'ready' or (deck['status'] == 'blocked' and time.time() < told.get('again', 0))
        if same and settled:
            knows = up_to_date and not (lacks_answers and found['day'] < told['day'] + DAYS)
            if told['day'] == found['day'] or not knows:
                return None
        self._copy.make(col)
        return found

    def _send(
        self, anki: Anki, site: Client, deck: int, query: Query, found: Mapping[str, Any], listed: Sequence[str], sitting: float
    ) -> bool:
        """`sitting`: seconds for the files that nobody waits for."""
        (said, rows), again = snapshot(self._copy, found['number']), None
        col = self._copy.open()
        try:
            media = Media(Path(col.media.dir()))
            self._draw(anki, col, media, [row[0] for row in said['cards']])
            said['cards'] = [row for row in said['cards'] if row[0] in self._looks]
            for day in said['days']:
                day['cards'] = [card for card in day['cards'] if card in self._looks]
            cards = [row[0] for row in said['cards']]
            files = {card: media.here(self._looks[card].names) for card in cards}
            lacks = any(not media.mark(name) for card in cards for name in self._looks[card].names)
            # By the name that the site gives them.
            names = {media.mark(name)[0]: name for card in cards for name in files[card]}
            plan = {
                'deck': deck,
                'cards': [[card, self._looks[card].hash] for card in cards],
                'styles': list(dict.fromkeys(self._looks[card].style for card in cards)),
                'files': [media.mark(name) for name in names.values()],
            }
            missing = site.insist('POST', '/v1/addon/deck/plan', plan)
            lacking = [card for card in missing['cards'] if card in self._looks]  # never one of another deck
            wanted = [names[name] for name in missing['files'] if name in names]
            of_today = {name for card in said['days'][0]['cards'] for name in files[card]}
            first = [name for name in wanted if name in of_today]
            total, gone = len(lacking) + len(first) or 1, 0

            def went(count: int) -> None:
                nonlocal gone
                gone += count
                self.share = min(gone / total, 1)

            for piece in self._pieces(col, lacking, set(missing['styles'])):
                if anki.closed:
                    raise Closed
                site.insist('PUT', '/v1/addon/deck/cards', {'deck': deck} | piece)
                went(len(piece['cards']))
        finally:
            col.close()

        left = [name for name in wanted if name not in of_today]
        try:
            left = send_files(site, deck, media, first, lambda: not anki.closed, went) + left
        except SiteError as error:
            again = _later(error)
        if anki.closed:
            raise Closed
        site.insist('PUT', '/v1/addon/deck', {'deck': deck} | said)
        self.status = 'ready'
        # The reader can review by now: the rest has no hurry.
        col = self._copy.open()
        try:
            words, days = words_of(col, found['number'], rows, query), history(col, found['number'], self._copy.made)
            about = {'deck': deck, 'today': said['today'], 'ends': said['days'][0]['ends']}
            listed = send_listing(anki, site, about, words, days, listed)
            send_log(anki, site, deck, col, found['number'], self._copy.made)
        finally:
            col.close()
        until = time.monotonic() + sitting
        if not again:
            try:
                left = send_files(site, deck, media, left, lambda: not anki.closed and time.monotonic() < until)
                again = time.time() if left else None
            except SiteError as error:
                again = _later(error)
        if anki.closed:
            raise Closed
        self._remember(found, again, _changed(media.folder) if lacks else None, listed)
        return bool(left)

    def _remember(
        self, found: Mapping[str, Any], again: float | None, lacks: int | None = None, listed: Sequence[str] | None = None
    ) -> None:
        """
        `again`: from when to send it even if nothing changes. `lacks`: when the folder that has not all its files last
        changed. `listed`: see `send_listing`.
        """
        kept = {'mark': found['mark'], 'day': found['day'], 'again': again, 'lacks': lacks, 'list': listed}
        self._tell(**{name: value for name, value in kept.items() if value is not None})

    def _draw(self, anki: Anki, col: Collection, media: Media, cards: Sequence[int]) -> None:
        """
        Those that would look another way than the last time, or all if Anki has just opened. One that some other add-on
        does not let draw, or that does not fit in a request, stays out.
        """
        ids, names = ids2str(cards), {each.id: each.name for each in col.decks.all_names_and_ids()}
        now = {
            card: (*of, names.get(deck), names.get(home))
            for card, deck, home, *of in col.db.execute(
                f'''select c.id, c.did, c.odid, c.flags, n.mod, t.mtime_secs
                    from cards c join notes n on n.id = c.nid join notetypes t on t.id = n.mid where c.id in {ids}'''
            )
        }
        self._looks = {card: look for card, look in self._looks.items() if now.get(card) == look.of}
        failed, styles = None, {}
        for card in now.keys() - self._looks.keys():
            if anki.closed:
                raise Closed
            try:
                drawn, css = draw(col, card)
            except Exception as error:
                failed = error
                continue
            if drawn['style'] not in styles:
                styles[drawn['style']] = len(json.dumps(css)), media.named(css)
            weight, names_in_style = styles[drawn['style']]
            if len(json.dumps(drawn)) + weight > PIECE:
                continue
            sounds = [name for side in drawn['sounds'].values() for name in side if name]
            files = [*sounds, *media.named(drawn['front'], drawn['back']), *names_in_style]
            self._looks[card] = Look(now[card], drawn['hash'], drawn['style'], files)
        if failed and not self._looks:
            raise failed

    def _pieces(self, col: Collection, cards: Sequence[int], styles: set[str]) -> Iterator[dict[str, Any]]:
        """Each style with the first card that has it."""
        piece: dict[str, Any] = {'styles': [], 'cards': []}
        size = 0
        for card in cards:
            drawn, css = draw(col, card)
            new = {'hash': drawn['style'], 'css': css} if drawn['style'] in styles else None
            weight = len(json.dumps(drawn)) + (len(json.dumps(new)) if new else 0)
            if piece['cards'] and size + weight > PIECE:
                yield piece
                piece, size = {'styles': [], 'cards': []}, 0
            if new:
                piece['styles'].append(new)
                styles.discard(drawn['style'])
            piece['cards'].append(drawn)
            size += weight
        if piece['cards']:
            yield piece


def _blocked(col: Collection, number: int | None, others: Sequence[int]) -> str:
    """Why the site can't have it."""
    deck = col.decks.get(number, default=False) if number else None
    if not deck:
        return 'missing'
    if deck['dyn']:
        return 'filtered'
    if number in others or any(parent['id'] in others for parent in col.decks.parents(number)):
        return 'inside'
    if col.db.scalar(f'select count() from cards where {cards_of(col, number)}') > MOST_CARDS:
        return 'big'
    return '' if col.get_config('fsrs', False) else 'fsrs'


def _mark(col: Collection, number: int, query: Query) -> str:
    """It changes with anything that the site is told, but for the day."""
    inside, decks = cards_of(col, number), [*col.decks.deck_and_child_ids(number)]
    if col.get_config('applyAllParentLimits', False):
        decks += [parent['id'] for parent in col.decks.parents(number)]
    wanted, settings = ids2str(decks), ','.join(f"'{name}'" for name in SETTINGS)
    clock = datetime.now().astimezone().utcoffset()  # the site counts the days with it
    found = hashlib.sha1(json.dumps([str(clock), query]).encode())
    for rows in (
        f'select c.id, c.mod, n.mod from cards c join notes n on n.id = c.nid where c.id in (select id from cards where {inside}) order by 1',
        f'select id, mtime_secs from notetypes where id in (select mid from notes where id in (select nid from cards where {inside})) order by 1',
        f'select id, name, mtime_secs from decks where id in {wanted} order by 1',
        'select id, mtime_secs from deck_config order by 1',
        f'select key, hex(val) from config where key in ({settings}) order by 1',
    ):
        found.update(json.dumps(col.db.all(rows)).encode())
    return found.hexdigest()


def _changed(folder: str | Path) -> int:
    """When a file was last added to it."""
    return int(Path(folder).stat().st_mtime)


def _later(error: SiteError) -> float:
    """When to go on with the files. What is not a file does not wait for them."""
    if error.status != 429 and error.status < 500:
        raise error
    return time.time() + max(error.wait, 15 * 60)
