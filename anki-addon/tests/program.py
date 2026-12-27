"""
The process that `test_program.py` starts: Anki, opened by somebody who connects it and does one of three things. `scenes`:
takes one, undoes it, changes their mind about another, and connects it again. `deck`: reviews theirs on the site too.
`progress`: looks at theirs under the decks, and chooses what is there.
It imports nothing of ours, so that the add-on is the one Anki loads.
"""

from __future__ import annotations

import faulthandler
import json
import os
import sys
import threading
import time
import traceback
from pathlib import Path

import aqt
from aqt import gui_hooks
from aqt.addons import AddonsDialog, ConfigEditor
from aqt.profiles import ProfileManager
from aqt.qt import QApplication, QDesktopServices, QEventLoop, QMessageBox, QObject, Qt, QTimer, QUrl, pyqtSlot
from aqt.sound import av_player

# Before `test_program.py` gives up: where it is.
faulthandler.dump_traceback_later(100)

base = Path(os.environ['ANKI_BASE'])
# What it asks somebody who opens it for the first time.
profiles = ProfileManager(base)
profiles.setupMeta()
profiles.setLang('en_US')
profiles.set_update_check(False)
profiles.meta['check_for_addon_updates'] = False
profiles.create('Reader')
profiles.load('Reader')
profiles.save()
profiles.db.close()
report: dict = {'opened': [], 'uncaught': []}


def wait(until, what: str):
    end = time.monotonic() + 30
    while not (value := until()):
        if time.monotonic() > end:
            raise TimeoutError(what)
        QApplication.processEvents(QEventLoop.ProcessEventsFlag.AllEvents, 50)
        time.sleep(0.01)
    return value


def ask(web, code: str):
    answers: list = []
    web.evalWithCallback(code, answers.append)
    wait(lambda: answers, code)
    return answers[0]


def at_rest() -> None:
    """Twice, because what comes back from one thread of ours can start another."""
    for _ in range(2):
        QApplication.processEvents()
        wait(lambda: not any(each.name == 'nadeshiko' for each in threading.enumerate()), 'the site')


def our_link() -> list[str]:
    """The one at the top of Anki: how it goes and what it says. Without a dot, only its name."""
    ours = "document.getElementById('nadeshiko')"
    return ask(aqt.mw.toolbar.web, f'[{ours}.dataset.state, {ours}.title]')


def connect(from_the_menu: bool = False):
    """Our window, once it is connected. The first time it opens by itself."""
    mw = aqt.mw
    # Where no program plays sounds, Anki stops to say so.
    av_player.shutdown()
    av_player.players.clear()
    wait(lambda: mw.col and mw.web._domDone, 'the first page')
    window = wait(lambda: aqt.dialogs._dialogs['Nadeshiko'][1], 'our window')
    window.close()
    if from_the_menu:
        next(each for each in mw.form.menuTools.actions() if each.text() == 'Nadeshiko').trigger()
    else:
        report['toolbar'] = ask(mw.toolbar.web, "[...document.querySelectorAll('.hitem')].map((each) => each.id)")
        report['link'] = [wait(lambda: (now := our_link())[0] == 'off' and now, 'our link')]
        mw.toolbar.web.eval("document.getElementById('nadeshiko').click()")
    window = wait(lambda: aqt.dialogs._dialogs['Nadeshiko'][1], 'our window again')
    window.buttons['connect'].click()
    report['code'] = wait(lambda: window.code.text(), 'the code')
    report['title'] = wait(lambda: 'Ana' in window.title.text() and window.title.text(), 'the name')
    return window


def scenes_of_a_card() -> None:
    mw, window = aqt.mw, connect(from_the_menu=True)
    report['note'] = wait(lambda: mw.col.db.scalar("select guid from notes where guid like 'nadeshiko-%'"), 'the note')
    wait(lambda: 'Last synced' in window.text.text(), 'the end of the round')
    report['went'] = window.text.text().splitlines()[1:]
    report['link'] = [wait(lambda: 'in this add-on' in (now := our_link())[1] and now[0], 'the trouble in our link')]

    mw.col.decks.select(mw.col.decks.id('Mining'))
    mw.moveToState('review')
    reviewer = mw.reviewer
    wait(lambda: reviewer.state == 'question', 'a card')
    report['link'].append(our_link())
    note = reviewer.card.note()
    sentence = lambda: mw.col.get_note(note.id)['Sentence']
    report['before'] = sentence()
    button = "document.getElementById('nadeshiko-scene')"

    def scenes():
        reviewer._showAnswer()
        wait(lambda: ask(reviewer.bottom.web, f'!!{button} && !{button}.hidden'), 'our button')
        reviewer.bottom.web.eval(f'{button}.click()')
        opened = wait(QApplication.activeModalWidget, 'the window of the scenes')
        # The first one has lost its sound.
        report['gone'] = told(opened)
        opened.another_button.click()
        wait(opened.use_button.isEnabled, 'a scene')
        return opened

    def told(opened) -> str:
        wait(opened.another_button.isEnabled, 'an answer')
        return ask(opened.web, 'told.textContent')

    preview = scenes()
    preview.use_button.click()
    report['failed'] = told(preview)
    preview.use_button.click()
    wait(lambda: not QApplication.activeModalWidget(), 'the change')
    report['after'], report['undo'] = sentence(), mw.col.undo_status().undo
    mw.undo()
    wait(lambda: sentence() != report['after'], 'the undo')
    report['undone'] = sentence()

    preview = scenes()
    preview.use_button.click()
    preview.close()
    at_rest()
    report['closed'] = sentence()

    window.buttons['sync'].click()
    wait(lambda: 'Syncing' in window.text.text(), 'a round')
    QTimer.singleShot(200, lambda: QApplication.activeModalWidget().button(QMessageBox.StandardButton.Yes).click())
    window.buttons['disconnect'].click()
    wait(window.buttons['connect'].isVisible, 'the end of the link')
    window.buttons['connect'].click()
    wait(lambda: 'Update' in window.text.text(), 'a round with the new key')
    report['end'] = [window.title.text(), window.text.text().splitlines()[-1]]


def syncs_with_ankiweb(mw) -> list[str]:
    """From now on this Anki has an account there and syncs when it opens. What it would send stays here."""
    syncs = []

    def sync() -> None:
        syncs.append(mw.state)
        # What Anki tells when it has gone well: it goes on with the files.
        gui_hooks.sync_will_start()
        gui_hooks.media_sync_did_start_or_stop(True)
        gui_hooks.sync_did_finish()
        gui_hooks.media_sync_did_start_or_stop(False)

    mw.on_sync_button_clicked = sync
    mw.pm.set_custom_sync_url('http://127.0.0.1:9/')
    mw.pm.set_sync_key('key')
    return syncs


def links_without_ours(mw, window):
    """The reader takes our link away in our window, which the menu still opens, and puts it back."""
    links = lambda: ask(mw.toolbar.web, "[...document.querySelectorAll('.hitem')].map((each) => each.id)")
    window.toolbar.click()
    wait(lambda: 'sync' in (now := links()) and 'nadeshiko' not in now, 'the links without ours')
    config = json.loads((base / 'addons21' / 'nadeshiko' / 'meta.json').read_text())['config']
    report['without'] = [sorted(config), config['toolbar']]
    window.close()
    next(each for each in mw.form.menuTools.actions() if each.text() == 'Nadeshiko').trigger()
    window = wait(lambda: aqt.dialogs._dialogs['Nadeshiko'][1], 'our window from the menu')
    report['without'].append(window.toolbar.isChecked())
    window.toolbar.click()
    wait(lambda: 'nadeshiko' in links() and our_link()[0], 'our link again')
    return window


def deck_on_the_site() -> None:
    mw = aqt.mw
    window = links_without_ours(mw, connect())
    panel = window.deck
    yes = lambda: QTimer.singleShot(200, lambda: QApplication.activeModalWidget().button(QMessageBox.StandardButton.Yes).click())
    rows = lambda: mw.col.db.scalar('select count() from revlog')
    lines = lambda: [panel.list.item(n).text() for n in range(panel.list.count())]
    # Nothing is pressed in Anki from here on. The reader is in the browser, and comes back once they have reviewed there.
    wait(lambda: 'here and on Nadeshiko' in panel.text.text(), 'the deck on the site')
    comes = lambda: gui_hooks.focus_did_change(window, None)
    syncs = syncs_with_ankiweb(mw)
    wait(lambda: comes() or 'has paused' in window.text.text(), 'the notice that nothing goes in')
    report['held'] = panel.text.text()  # with nothing for them to do
    wait(lambda: comes() or 'Sync Anki first' in panel.text.text(), 'the need of a sync')
    report['link'].append(wait(lambda: '1 answer is waiting' in (now := our_link())[1] and now[0], 'the answer in our link'))
    at_rest()
    mw.activateWindow()
    comes()
    at_rest()
    report['syncs'] = [len(syncs)]
    mw.col.db.execute('update col set mod = mod - 600000')
    wait(lambda: comes() or 'will come in when you stop reviewing' in panel.text.text(), 'the wait')
    report['syncs'].append(len(syncs))
    report['name'], report['fsrs'], before = panel.name.text(), mw.col.get_config('fsrs'), rows()
    wait(lambda: panel.button.isVisible() and lines(), 'the list')
    report['added'], report['undo'], report['backups'] = rows() - before, mw.col.undo_status().undo, len(os.listdir(mw.pm.backupFolder()))
    report['list'] = [line.split(' · ', 1)[1] for line in lines()]
    report['enabled'] = [panel.button.isEnabled()]
    panel.list.setCurrentRow(0)
    report['enabled'].append(panel.button.isEnabled())
    yes()
    panel.button.click()
    wait(lambda: any('no longer' in line for line in lines()), 'the end of the sync')
    report['left'] = rows() - before
    at_rest()
    wait(lambda: 'Last synced' in window.text.text(), 'the last round')
    report['link'].append(wait(lambda: (now := our_link())[0] == 'ready' and now[0], 'the end in our link'))
    mw.pm.set_sync_key(None)

    # A developer goes back to the real site, in Anki's window for that. The key of theirs goes back to their copy.
    report['where'] = [window.windowTitle()]
    editor = ConfigEditor(AddonsDialog(mw.addonManager), 'nadeshiko', mw.addonManager.getConfig('nadeshiko'))
    editor.form.editor.setPlainText(json.dumps(mw.addonManager.addonConfigDefaults('nadeshiko')))
    editor.accept()
    wait(window.buttons['connect'].isVisible, 'the end of the link')
    report['where'].append(window.windowTitle())
    report['help'] = 'Tools → Nadeshiko' in mw.addonManager.addonConfigHelp('nadeshiko')
    at_rest()


def progress_under_the_decks() -> None:
    mw = aqt.mw
    window = connect()
    panel = "document.getElementById('nadeshiko-progress')"
    says = lambda: ask(mw.web, f"{panel}.innerText.replace(/\\s+/g, ' ').trim()")
    press = lambda act: mw.web.eval(f"""{panel}.querySelector('[data-act="{act}"]').click()""")
    report['counting'] = wait(lambda: 'Working out' in (now := says()) and now, 'the panel')
    # It is not drawn again by Anki: what they had scrolled to stays there.
    mw.web.eval('window.before = true')
    window.buttons['sync'].click()
    report['shows'] = wait(lambda: 'A film' in (now := says()) and now, 'the title')
    wait(lambda: ask(mw.web, f"!!{panel}.querySelector('.cover').style.backgroundImage"), 'its cover')
    report['drawn'] = ask(mw.web, 'window.before')
    press('open:0')
    press('fold')
    report['folded'] = wait(lambda: 'A film' not in (now := says()) and now, 'the panel folded')
    mw.deckBrowser.refresh()
    wait(lambda: not ask(mw.web, 'window.before'), 'the page again')
    report['again'] = says() == report['folded']
    press('fold')
    wait(lambda: 'A film' in says(), 'the panel unfolded')

    opened = lambda: [each for each in QApplication.topLevelWidgets() if hasattr(each, 'rows') and each.isVisible()]
    press('settings')
    [settings] = wait(opened, 'its settings')
    report['from'] = [name for name, button in settings.of.items() if button.isChecked()]
    settings.of['pinned'].click()
    wait(lambda: 'Pin the anime' in says(), 'the need of a title')
    settings.search.setText('ano')
    wait(lambda: settings.list.count() == 1, 'what was looked for')
    settings.list.item(0).setCheckState(Qt.CheckState.Checked)
    wait(lambda: 'Another film' in says(), 'the pinned title')
    settings.close()

    window.progress.click()
    wait(lambda: not says(), 'the decks without the panel')
    window.progress.click()
    wait(lambda: 'Another film' in says(), 'the panel from the menu')
    config = json.loads((base / 'addons21' / 'nadeshiko' / 'meta.json').read_text())['config']
    report['chosen'] = {name: value for name, value in config.items() if name.startswith('progress')}
    QTimer.singleShot(200, lambda: QApplication.activeModalWidget().button(QMessageBox.StandardButton.Yes).click())
    window.buttons['disconnect'].click()
    wait(lambda: not says(), 'the end of the link')
    at_rest()
    report['kept'] = json.loads((base / 'Reader' / 'nadeshiko-progress.json').read_text())


def start() -> None:
    try:
        {'scenes': scenes_of_a_card, 'deck': deck_on_the_site, 'progress': progress_under_the_decks}[os.environ['READER']]()
        report['trouble'] = ''
    except BaseException as error:
        report['trouble'] = repr(error)
    (base / 'report.json').write_text(json.dumps(report))
    aqt.mw.unloadProfileAndExit()


def uncaught(kind: type, error: BaseException, trace: object) -> None:
    """Anki would open a window about it, and here nobody closes it."""
    traceback.print_exception(kind, error, trace, file=sys.__stdout__)
    report['uncaught'].append(repr(error))


class Browser(QObject):
    """Nothing opens in the browser of whoever runs the tests."""

    @pyqtSlot(QUrl)
    def open(self, url: QUrl) -> None:
        report['opened'].append(url.toString())


browser = Browser()
QDesktopServices.setUrlHandler('https', browser.open)
sys.excepthook = uncaught
gui_hooks.main_window_did_init.append(lambda: QTimer.singleShot(0, start))
aqt.run()
