"""Each module does one thing and says which. Here they are joined, for each profile that opens."""

from __future__ import annotations

import hashlib
import json
import platform
import time
import uuid
from collections.abc import Callable, Mapping
from datetime import datetime
from functools import partial
from pathlib import Path
from typing import Any
from urllib.parse import quote

import anki.buildinfo
import aqt
from anki.cards import Card
from anki.errors import SearchError
from aqt import gui_hooks, mw
from aqt.main import AnkiQt
from aqt.qt import QApplication, QTimer
from aqt.utils import openLink, tooltip

from .account import Account
from .cards import Note, look, word_of
from .change import Changed, put_back, scene_fields, swap
from .choices import PROGRESS as UNDER_DECKS, UNFOLDED, choose, chosen, is_on
from .choosing import Choosing
from .client import SiteError, fetch
from .deck import Decks
from .jobs import Anki, Closed, Jobs, aside, free
from .journal import FOLDER, Journal
from .kept import Kept
from .leave import clean_when_deleted
from .names import send_names
from .notes import receive
from .own import bring
from .panel import DeckNews, DeckPanel
from .preview import Preview
from .progress import Progress
from .reviews import send_history, send_reviews
from .scenes import Scenes, write
from .server import server, when_it_changes
from .store import ACCOUNT, PROGRESS, SENT, of_everybody, of_profile
from .texts import Told, language, problem, say
from .toolbar import Glance, put_in_toolbar
from .underdecks import put_under_decks
from .waiting import Waiting
from .window import NAME, Window, clock, put_in_menus
from .words import send_words

VERSION = json.loads(Path(__file__).with_name('manifest.json').read_text(encoding='utf8'))['human_version']
SYSTEM = {'Darwin': 'macOS'}.get(platform.system(), platform.system())
ABOUT = {'anki': anki.buildinfo.version, 'addon': VERSION, 'system': SYSTEM}
AGENT = f'Nadeshiko-Anki/{VERSION} (Anki {anki.buildinfo.version}; {SYSTEM})'
PAGE = 'https://nadeshiko.co/link/anki'
REMEMBERED = 200
# Seconds. The first is that of a code: whoever takes longer to choose their deck waits until the next round.
TO_CHOOSE, TO_CHANGE = 10 * 60, 5 * 60
UNTOUCHED, BETWEEN_SYNCS = 5 * 60, 30 * 60
COUNTING, COUNTS = 30, 4
"""Seconds between two looks at a title that the site is counting for the first time, and how many looks."""

log = mw.addonManager.get_logger(__name__)


class Profile:
    """What lives as long as one profile of Anki is open."""

    def __init__(self) -> None:
        self.name = mw.pm.name
        self.store, self.sent = of_profile(ACCOUNT), of_profile(SENT)
        self.progress = Progress(of_profile(PROGRESS), lambda: mw.taskman.run_on_main(draw_progress))
        self.account = Account(self.store, server(), AGENT, ABOUT, linked, self.progress.forget)
        self.problem = ''
        self.history: float | None = None
        """How much of the whole history has gone, from 0 to 1, while it goes."""
        folder = Path(mw.pm.profileFolder())
        self.journal = Journal(folder / FOLDER)
        self.waiting = Waiting(self.sent, self.journal, mw.pm.backupFolder())
        self.decks, self.kept = Decks(self.sent, folder), Kept(self.sent)
        self.pressed = False
        """The reader has asked for this round with the button."""
        self.heard: Mapping[str, Any] | None = None
        """What the site said in the last round that did all there was to do."""
        self.synced = time.monotonic() - BETWEEN_SYNCS
        """When we last asked for Anki's own sync."""
        self.closed = False

    def fetch(self, url: str) -> bytes:
        return fetch(url, AGENT, self.account.server.files)


here: Profile | None = None
"""The one that is open, or was the last."""


def work(anki: Anki) -> None:
    mine = here
    if not (key := mine.account.key):
        return
    try:
        _round(anki, mine, key)
    except SiteError as error:
        # The key that is no longer good can be an earlier one: the reader has disconnected, and maybe connected again.
        if error.status != 401 or mine.account.key == key:
            raise


def _round(anki: Anki, mine: Profile, key: str) -> None:
    """Asks the site what there is to do, and does it."""
    store, sent, site = mine.store, mine.sent, mine.account.site()
    link = hashlib.sha256(key.encode()).hexdigest()[:16]
    if sent.get('link') != link:
        sent.start_over(link=link)  # nothing of this is in another account
        mine.kept, mine.heard = Kept(sent), None
        mine.progress.forget()
    state = site.ask('GET', '/v1/addon/state')
    # Before anything else of the answer, which one day will not be what this version expects.
    if _numbers(VERSION) < _numbers(state['minVersion']):
        raise Told('old')
    if anki.glance and state == mine.heard and not state.get('own') and not any(deck['answers'] for deck in state['decks']):
        return
    words, wanted = state['words'], state['options']
    choose = wanted['words'] and not words and not state['decks']
    news = {'account': state['account']['name'], 'profiles': state['profiles'], 'decks': state['decks'], 'hold': state['onHold']}
    store.set(**news, words=words, choose=choose)

    seen: dict[str, Mapping[int, Note]] = {}
    troubles: list[Exception] = []

    def cards_of(search: str) -> Mapping[int, Note]:
        if search not in seen:
            try:
                seen[search] = anki.read(lambda col: look(col, search))
            except SearchError:
                raise Told('search') from None
        return seen[search]

    def do(part: Callable[[], Any]) -> Any:
        """What fails in one part does not stop the others, unless it would fail in all of them."""
        try:
            return part()
        except Closed:
            raise
        except Exception as error:
            status = error.status if isinstance(error, SiteError) else None
            if status in (0, 401, 429):
                raise
            if not (status == 403 and error.answer):  # the site's own 403: the reader has just turned it off
                troubles.append(error)

    def history() -> None:
        mine.history = 0
        try:
            tell = partial(setattr, mine, 'history')
            send_history(anki, site, sent, state['history'], cards_of(state['history']['decksQuery']), tell)
        except SiteError as error:
            if error.status != 404:  # nobody wants it any more: called off on the site, or another Anki brings it
                raise
        finally:
            mine.history = None

    def send_deck(deck: Mapping[str, Any], hurry: bool) -> None:
        ours, others = mine.decks.of(deck['id']), [each for each in state['decks'] if each is not deck]
        there = [each['ankiId'] for each in others if each['ankiId'] is not None and each['status'] != 'blocked']
        try:
            left = ours.send(anki, site, deck, words, jobs.up_to_date, state['onHold'], there, hurry)
        except SiteError as error:
            if error.status != 404:
                raise
            left = True  # the reader has removed it meanwhile
        else:
            known = [each | {'status': ours.status} if each['id'] == deck['id'] else each for each in store.get('decks')]
            store.set(decks=known)
            if deck['status'] == 'asked' and ours.status == 'ready':
                jobs.attend(0)
            # Its answers waited to know which deck of Anki it is.
            left = left or (ours.status == 'ready' and deck['ankiId'] is None and deck['answers'] > 0)
        if left:
            mw.taskman.run_on_main(partial(jobs.ring, 30))

    def own_words() -> None:
        """The words of the site, in a deck of their own."""
        if not jobs.up_to_date:
            mw.taskman.run_on_main(sync_first)
            return
        came, wait = bring(anki, site, mine.fetch, mine.waiting)
        if came:
            mw.taskman.run_on_main(partial(tooltip, say('own_words', n=came)))
        if wait is not None:
            mw.taskman.run_on_main(partial(jobs.ring, wait))

    def own_scenes() -> None:
        """What the cards of a deck that left had of their own."""
        if not jobs.up_to_date:
            mw.taskman.run_on_main(sync_first)  # another computer may have more of it
        elif mw.media_syncer.is_syncing() or mine.kept.bring(anki, site, state['kept'], words):
            mw.taskman.run_on_main(partial(jobs.ring, 15))

    do(lambda: send_names(anki, site, sent, ABOUT))
    now, mine.pressed = mine.pressed, False
    mine.decks.keep([deck['id'] for deck in state['decks']])
    if state['decks']:
        # Before anybody looks at the cards, which change with this.
        take = lambda: mine.waiting.take(anki, site, state['decks'], jobs.up_to_date, now, state['onHold'])
        came, wait = do(take) or (0, None)
        if came:
            mw.taskman.run_on_main(partial(tell, came))
        if wait:
            mw.taskman.run_on_main(partial(jobs.ring, wait))
        if mine.waiting.why == 'answers_sync':
            mw.taskman.run_on_main(sync_first)
    if state['history']:
        do(history)
    new = do(lambda: receive(anki, site, mine.fetch, say('undo_notes'))) if state['waiting'] else 0
    for n, deck in enumerate(state['decks'], 1):
        do(partial(send_deck, deck, any(each['status'] == 'asked' for each in state['decks'][n:])))
    if state.get('kept'):
        do(own_scenes)
    if state.get('own') and not state['onHold']:
        do(own_words)
    if wanted['words'] and words:
        do(lambda: send_words(anki, site, sent, words, cards_of(words['decksQuery'])))
    if wanted['reviews'] and state['reviews']:
        do(lambda: send_reviews(anki, site, sent, state['reviews'], state['imported'], cards_of))
    store.set(last={'at': int(time.time()), 'new': new or 0})
    if is_on(UNDER_DECKS):
        look_at_progress(mine, anki.read(lambda col: col.sched.day_cutoff))
    if troubles:
        raise troubles[0]
    mine.problem, mine.heard = '', state


def failed(error: Exception) -> None:
    here.problem = problem(error)
    if isinstance(error, Told):
        return
    here.problem += ' ' + say('again')
    if not isinstance(error, SiteError):
        log.error('a round of work failed', exc_info=error)
    elif error.status == 401:
        here.problem = ''
        here.account.forget(problem(error))
    else:
        log.warning('the site answered: %s', error)
        jobs.hold(error.wait)
        if not error.status:
            here.heard = None  # with network again, a glance does all of it, and the toolbar does not go on saying this


def look_at_progress(mine: Profile, cutoff: int | None = None, times: int = COUNTS) -> None:
    """What the panel under the decks shows. It is there to be looked at, so nobody is told when it does not come."""
    try:
        counting = mine.progress.ask(mine.account.site(), mine.fetch, chosen('progressFrom'), cutoff)
    except SiteError as error:
        log.info('no progress: %s', error)
    except Exception:
        log.exception('the progress was not understood')
    else:
        if counting and times:
            again = lambda: mine.closed or not mine.account.key or see_progress(mine, times - 1)
            mw.taskman.run_on_main(lambda: QTimer.singleShot(COUNTING * 1000, again))


def see_progress(mine: Profile, times: int = COUNTS) -> None:
    """From the main thread."""
    aside(partial(look_at_progress, mine, times=times), lambda _: None, lambda error: None)


def show_progress() -> None:
    draw_progress()
    if is_on(UNDER_DECKS) and here.account.key:
        see_progress(here)  # it was not asked for while it was away


def progress_to_show() -> Progress | None:
    shown = here and here.name == mw.pm.name and here.account.key and is_on(UNDER_DECKS)
    return here.progress if shown else None


def open_title(place: int) -> None:
    """The panel can be of a moment ago, with one more."""
    if place < len(titles := here.progress.answer['titles']):
        openLink(titles[place]['url'])


def choose_progress() -> None:
    mine = here
    look_for = lambda text: mine.account.site().ask('GET', '/v1/addon/titles' + (f'?q={quote(text)}' if text else ''))
    Choosing(mine.progress, look_for, draw_progress, show_progress).show()


def how_it_goes() -> str:
    lines, last = [], here.store.get('last')
    if here.history is not None:
        lines.append(say('history', share=round(100 * here.history)))
    elif jobs.working:
        lines.append(say('syncing'))
    elif last:
        lines.append(say('last', when=clock(last['at'])))
        if last['new']:
            lines.append(say('new_notes', n=last['new']))
    if here.problem:
        lines.append(here.problem)
    elif here.store.get('choose'):
        lines.append(say('choose'))
    if here.store.get('hold'):
        lines.append(say('hold'))
    return '\n'.join(lines)


def deck_news() -> DeckNews | None:
    """What there is to say of the decks."""
    decks, waiting = here.store.get('decks'), here.waiting
    if not decks:
        return None
    if len(decks) == 1:
        says = how_it_is(decks[0])
    elif all(deck['status'] == 'ready' and here.decks.of(deck['id']).share is None for deck in decks):
        says = say('decks_ready')
    else:
        says = '\n'.join(f'{deck["name"]}: {how_it_is(deck)}' for deck in decks)
    if waiting.why:
        says += '\n' + say(waiting.why, n=waiting.count)
    return DeckNews(', '.join(deck['name'] for deck in decks), says)


def at_a_glance() -> Glance:
    """The same for the toolbar, which Anki draws before a profile is open."""
    if not here or here.name != mw.pm.name:
        return Glance('starting')
    if not here.account.key:
        return Glance('off', here.account.problem or say('connect_title'))
    store, decks = here.store, here.store.get('decks') or []
    count, why = (here.waiting.count, here.waiting.why) if decks else (0, '')
    says = [how_it_goes(), *(f'{deck["name"]}: {how_it_is(deck)}' for deck in decks if deck['status'] in ('asked', 'blocked'))]
    if why:
        says.append(say(why, n=count))
    says = '\n'.join(filter(None, says))
    if count or here.problem or store.get('choose') or store.get('hold') or any(deck['status'] == 'blocked' for deck in decks):
        return Glance('waits', says)
    if here.heard is None or any(deck['status'] == 'asked' for deck in decks):
        return Glance('starting', says or say('syncing'))
    return Glance('ready', says)


def how_it_is(deck: Mapping[str, Any]) -> str:
    ours = here.decks.of(deck['id'])
    if ours.share is not None:
        return say('deck_sending', share=round(100 * ours.share))
    # What it weighs is only known on the site.
    return say(f'deck_{ours.told.get("blocked", "big") if deck["status"] == "blocked" else deck["status"]}')


def linked() -> None:
    """The reader goes on in the browser, where they choose their deck."""
    jobs.ring()
    jobs.attend(TO_CHOOSE)


def tell(came: int) -> None:
    """Only while the reader is in Anki: over another program it would be in the way."""
    if QApplication.activeWindow():
        tooltip(say('came_in', n=came))


def welcome(mine: Profile) -> None:
    """The first time on this computer the window opens by itself, once Anki has nothing else to say."""
    if mine.closed:
        return
    if mw.state != 'deckBrowser' or not free():
        QTimer.singleShot(1000, partial(welcome, mine))
    elif not any(each.get('welcomed') or each.get('key') for each in of_everybody(ACCOUNT)):
        mine.store.set(welcomed=True)
        aqt.dialogs.open(NAME)


def sync_first() -> None:
    """
    Anki's own sync, when only that keeps the answers waiting. It is the one it does when it opens, for readers who let it,
    and it forgets what Ctrl+Z would undo: only when they have come to its main window, or to ours, and have not changed
    anything lately.
    """
    if not free() or mw.state not in ('deckBrowser', 'overview') or not isinstance(QApplication.activeWindow(), (AnkiQt, Window)):
        return
    if not mw.can_auto_sync() or mw.media_syncer.is_syncing() or time.monotonic() - here.synced < BETWEEN_SYNCS:
        return
    if time.time() - mw.col.mod / 1000 > UNTOUCHED:
        here.synced = time.monotonic()
        mw.on_sync_button_clicked()


def sync_now() -> None:
    """With answers that wait for what the reader did on other devices, Anki's own sync goes first. When it ends, ours begins."""
    here.pressed = True
    if here.waiting.count and not jobs.up_to_date:
        mw.on_sync_button_clicked()
    else:
        jobs.ring()


def settings() -> None:
    openLink(here.store.get('page', PAGE))
    jobs.attend(TO_CHANGE)


def make_window() -> Window:
    panel = lambda window: DeckPanel(window, deck_news, here.journal, jobs.ring, clock)
    return Window(here.account, how_it_goes, sync_now, settings, panel, show_progress)


def scene_place(card: Card) -> tuple[Mapping[str, Any], dict[str, str]] | None:
    """How the reader's profile on the site fills this note, and what to ask for another scene with, if it can have one."""
    note, kind = card.note(), card.note_type()['name']
    profiles = [each for each in here.store.get('profiles', []) if each['model'] == kind]
    if not here.account.key or not profiles:
        return None
    deck = mw.col.decks.name(card.current_deck_id())
    profile = next((each for each in profiles if each['deck'] == deck), profiles[0])
    words = here.store.get('words') or {}
    query = {'wordField': profile['key'] or words.get('wordField'), 'readingField': words.get('readingField')}
    word = word_of(dict(note.items()), query)
    if not word.text or not scene_fields(profile['fields'], note):
        return None
    return profile, {'word': word.text, 'reading': word.reading, 'locale': language()}


def another_scene(card: Card) -> None:
    if not (place := scene_place(card)):
        return
    store, site, note_id = here.store, here.account.site(), card.nid
    fields, wanted, now = place[0]['fields'], place[1], ' '.join(mw.col.get_note(note_id).fields).lower()

    def ask(seen: list[str]) -> list[Mapping[str, Any]]:
        # The site only looks at the last hundred.
        found = site.ask('POST', '/v1/addon/scenes', wanted | {'exclude': seen[-100:], 'limit': 3})
        if found['why']:
            raise Told(found['why'])
        # Not the one that is there already: its files have the name of the scene, in lower case since Anki 26.
        return [scene for scene in found['scenes'] if scene['id'].lower() not in now]

    def remember(changed: Changed) -> None:
        store.add('scenes', changed.entry, REMEMBERED)

    def use(scene: Mapping[str, Any], files: dict[str, bytes], done: Callable[[], None], failed: Callable[[Exception], None]) -> None:
        """The site counts the changes of a day: one is kept before, and is spent or given back afterwards."""
        claim = str(uuid.uuid4())

        def count(action: str) -> Any:
            return site.ask('POST', '/v1/addon/swaps', {'action': action, 'id': claim})

        def put(quota: Mapping[str, Any]) -> None:
            if not quota['allowed']:
                resets = datetime.fromisoformat(quota['resetAtUtc'].replace('Z', '+00:00')).timestamp()
                return failed(Told('limit', limit=quota['limit'], when=clock(int(resets))))
            if window.closed:
                return settle('release')
            op = lambda col: swap(col, note_id, fields, scene['values'], files, say('scene'))
            write(op, lambda changed: (remember(changed), done(), settle('confirm')), lambda error: (settle('release'), failed(error)))

        def settle(action: str) -> None:
            aside(partial(count, action), lambda _: None, lambda error: log.warning('a change was not counted: %s', error))

        aside(partial(count, 'reserve'), put, failed)

    def back() -> None:
        op = lambda col: put_back(col, earlier, say('back'))
        write(op, remember, lambda error: tooltip(problem(error)))

    earlier = next((each for each in reversed(store.get('scenes', [])) if each['note'] == note_id), None)
    window = Preview(store, ask, here.fetch, use, back if earlier else None)
    window.show()


def _numbers(version: str) -> list[int]:
    return [int(part) for part in version.split('.')]


def _opened() -> None:
    global here
    here = Profile()
    QTimer.singleShot(1000, partial(welcome, here))


def _closing() -> None:
    here.closed = True
    here.account.cancel()


jobs = Jobs(work, failed)
gui_hooks.profile_did_open.append(_opened)
gui_hooks.profile_will_close.append(_closing)
scenes = Scenes(lambda card: bool(scene_place(card)), another_scene, say('scene'), 'Shift+S')
put_in_menus(make_window)
put_in_toolbar(at_a_glance, lambda: aqt.dialogs.open(NAME))
draw_progress = put_under_decks(progress_to_show, {
    'fold': lambda: (choose(UNFOLDED, not is_on(UNFOLDED)), draw_progress()),
    'settings': choose_progress,
    'site': lambda: openLink(here.progress.answer['page'].partition('#')[0]),
    'pick': lambda: openLink(here.progress.answer['page']),
    'open': open_title,
})
when_it_changes(lambda: (here.account.move(server()), mw.toolbar.draw(), draw_progress()))
clean_when_deleted(AGENT, lambda: [here.store, here.sent, here.progress.store])
