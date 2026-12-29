"""
"Another scene" while reviewing: a button next to Edit, a key, and an entry in the menu. None of it is in the card.

`Scenes(wanted, show)`: `wanted(card)` says whether to offer it for that card; `show(card)` opens it. `write` puts the
scene in the note.
"""

from __future__ import annotations

import html
import json
from collections.abc import Callable
from typing import Any

from anki.cards import Card
from anki.collection import Collection
from aqt import gui_hooks, mw
from aqt.operations import CollectionOp
from aqt.qt import QMenu, QTimer
from aqt.reviewer import Reviewer, ReviewerBottomBar

from .change import Changed

MESSAGE = 'nadeshiko:scene'

# The bar has a fixed height and no scroll, and its answer buttons must stay where the reader's hand expects them. So
# ours floats after Edit, leaves its words when they would touch another button, and goes when its picture would too.
# The picture is `mdiImageRefreshOutline` of Material Design Icons (Apache 2.0), the one the site uses for this.
STYLE = '''<style>
#innertable td.stat { white-space: nowrap; }
#nadeshiko-scene { position: absolute; min-width: 0; margin-inline-start: 0; }
#nadeshiko-scene svg { width: 1.2em; height: 1.2em; vertical-align: -0.25em; fill: currentColor; }
</style>'''
BUTTON = '''
<button id="nadeshiko-scene" title="%(title)s" aria-label="%(label)s" onclick="pycmd('%(message)s');" hidden>
<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.68 13.25C13.45 14.15 12.54 15.47 12.18 17H6.5L9.25 13.47L11.21
15.83L13.96 12.29L14.68 13.25M5 19V5H19V12.03C19.7 12.09 20.38 12.24 21 12.5V5C21 3.9 20.11 3 19 3H5C3.9 3 3 3.9 3 5V19C3
20.11 3.9 21 5 21H12.5C12.24 20.38 12.09 19.7 12.03 19H5M22 18.5V14.5L20.83 15.67C20.11 14.95 19.11 14.5 18 14.5C15.79
14.5 14 16.29 14 18.5S15.79 22.5 18 22.5C19.68 22.5 21.12 21.47 21.71 20H20C19.54 20.61 18.82 21 18 21C16.62 21 15.5
19.88 15.5 18.5S16.62 16 18 16C18.69 16 19.32 16.28 19.77 16.73L18 18.5H22Z"/></svg><span> %(label)s</span></button>
<script>
{
  const button = document.getElementById('nadeshiko-scene'), words = button.querySelector('span');
  // Another add-on may have made its own bar.
  const home = document.querySelector('#innertable td.stat') ?? document.body;
  let wanted = false;
  const fits = () => {
    const mine = button.getBoundingClientRect();
    const touches = (other) => {
      const its = other.getBoundingClientRect();
      return other !== button && its.width && its.left < mine.right && its.right > mine.left;
    };
    return mine.right <= innerWidth && mine.bottom <= innerHeight && ![...document.querySelectorAll('button')].some(touches);
  };
  const place = () => {
    // Each time, to stay after the buttons that others have added since, and not under them.
    home.append(button);
    button.hidden = !wanted;
    words.hidden = false;
    if (!fits()) words.hidden = true;
    if (!fits()) button.hidden = true;
  };
  window.nadeshikoScene = (on) => { wanted = on; place(); };
  addEventListener('resize', place);
  const middle = document.getElementById('middle');
  if (middle) new MutationObserver(place).observe(middle, { childList: true });
}
</script>'''


class Scenes:
    def __init__(self, wanted: Callable[[Card], bool], show: Callable[[Card], None], label: str, key: str) -> None:
        self._wanted, self._show, self._label, self._key = wanted, show, label, key
        gui_hooks.webview_will_set_content.append(self._add_button)
        gui_hooks.webview_did_receive_js_message.append(self._pressed)
        gui_hooks.state_shortcuts_will_change.append(self._add_key)
        gui_hooks.reviewer_will_show_context_menu.append(self._add_to_menu)
        # Its translation would give the answer away, so it comes with the answer.
        gui_hooks.reviewer_did_show_question.append(lambda card: self._offer(False))
        gui_hooks.reviewer_did_show_answer.append(lambda card: self._offer(self._wanted(card)))

    def open(self) -> None:
        reviewer = mw.reviewer
        if mw.state == 'review' and reviewer.state == 'answer' and reviewer.card and self._wanted(reviewer.card):
            self._show(reviewer.card)

    def _add_button(self, page: Any, context: object) -> None:
        if isinstance(context, ReviewerBottomBar):
            texts = {'title': f'{self._label} ({self._key})', 'label': self._label, 'message': MESSAGE}
            page.head += STYLE
            page.body += BUTTON % {name: html.escape(text) for name, text in texts.items()}

    def _offer(self, on: bool) -> None:
        mw.reviewer.bottom.web.eval(f'window.nadeshikoScene?.({json.dumps(on)});')

    def _pressed(self, handled: tuple[bool, Any], message: str, context: object) -> tuple[bool, Any]:
        if message != MESSAGE or not isinstance(context, ReviewerBottomBar):
            return handled
        # A window opened from inside a message of a page leaves that page waiting for its answer.
        QTimer.singleShot(0, self.open)
        return True, None

    def _add_key(self, state: str, shortcuts: list[tuple[str, Callable[[], None]]]) -> None:
        if state == 'review':
            shortcuts.append((self._key, self.open))

    def _add_to_menu(self, reviewer: Reviewer, menu: QMenu) -> None:
        if reviewer.state == 'answer' and reviewer.card and self._wanted(reviewer.card):
            menu.addSeparator()
            menu.addAction(self._label, self.open)


def write(op: Callable[[Collection], Changed], done: Callable[[Changed], None], failed: Callable[[Exception], None]) -> None:
    """Runs `swap` or `put_back`, and shows the card again at once, on the side it was and with its new sound."""
    reviewer = mw.reviewer

    def written(result: Changed) -> None:
        done(result)
        if mw.state == 'review' and reviewer.card and reviewer.card.nid == result.entry['note']:
            reviewer._redraw_current_card()

    # In the name of the reviewer, which then leaves its screen to us. By itself it would wait for the window to have
    # the focus, and go back to the question when the scene gives the note one more card.
    CollectionOp(mw, op).success(written).failure(failed).run_in_background(initiator=reviewer)
