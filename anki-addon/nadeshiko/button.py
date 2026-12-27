"""
The button at the foot of the list of decks. Its dot says how it goes, and pressing it opens our window. It is nowhere else:
while reviewing nothing of ours calls for attention.

`Button(look, show)`: `look()` says how it goes, from what is in memory; `show()` opens the window.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any, NamedTuple

from aqt import gui_hooks, mw
from aqt.deckbrowser import DeckBrowserBottomBar
from aqt.qt import QTimer, qconnect

from .window import NAME

MESSAGE = 'nadeshiko:window'
EVERY = 1000
"""Milliseconds between two looks."""


class Glance(NamedTuple):
    state: str
    """`off`, `starting`, `waits` or `ready`: see STYLE."""
    mark: str = ''
    """What goes after the name: how many answers wait, or that there is something to read."""
    says: str = ''


# The colors are Anki's own, for its light and its dark. `off` is also hollow, for whoever does not tell red from green.
STYLE = '''<style>
#nadeshiko-sync { white-space: nowrap; }
#nadeshiko-sync i { display: inline-block; box-sizing: border-box; width: 8px; height: 8px; border-radius: 50%; margin-inline-end: 6px;
  vertical-align: 0.05em; border: 2px solid var(--dot); background: var(--dot); --dot: var(--fg-subtle); }
#nadeshiko-sync[data-state=ready] i { --dot: var(--state-review); }
#nadeshiko-sync[data-state=waits] i { --dot: var(--flag-2); }
#nadeshiko-sync[data-state=off] i { --dot: var(--accent-danger); background: none; }
</style>'''
BUTTON = '''
<button id="nadeshiko-sync" onclick="pycmd('%(message)s');"><i></i><span>%(name)s</span><b></b></button>
<script>
{
  const button = document.getElementById('nadeshiko-sync'), name = button.querySelector('span');
  // After those of Anki, unless another add-on has made its own bar.
  document.querySelector('#header td')?.append(' ', button);
  // Anki sets the height of the bar when it draws it, and what goes to another line later is not seen.
  const place = () => {
    name.hidden = false;
    const before = button.previousElementSibling;
    name.hidden = !!before && button.getBoundingClientRect().top >= before.getBoundingClientRect().bottom;
  };
  window.nadeshikoSync = (state, mark, says) => {
    button.dataset.state = state;
    button.querySelector('b').textContent = mark && ` (${mark})`;
    button.title = says;
    button.setAttribute('aria-label', [name.textContent + (mark && ` (${mark})`), says].filter(Boolean).join('. '));
    place();
  };
  addEventListener('resize', place);
  %(show)s
}
</script>'''


class Button:
    def __init__(self, look: Callable[[], Glance], show: Callable[[], None]) -> None:
        self._look, self._show = look, show
        self._shown: Glance | None = None
        gui_hooks.webview_will_set_content.append(self._add)
        gui_hooks.webview_did_receive_js_message.append(self._pressed)
        # Like the window, it looks for itself instead of being told.
        timer = QTimer(mw)
        qconnect(timer.timeout, self._refresh)
        timer.start(EVERY)

    def _add(self, page: Any, context: object) -> None:
        if isinstance(context, DeckBrowserBottomBar):
            self._shown = self._look()
            page.head += STYLE
            page.body += BUTTON % {'message': MESSAGE, 'name': NAME, 'show': _call(self._shown)}

    def _refresh(self) -> None:
        if mw.state == 'deckBrowser' and (glance := self._look()) != self._shown:
            self._shown = glance
            mw.bottomWeb.eval(_call(glance))

    def _pressed(self, handled: tuple[bool, Any], message: str, context: object) -> tuple[bool, Any]:
        if message != MESSAGE or not isinstance(context, DeckBrowserBottomBar):
            return handled
        # A window opened from inside a message of a page leaves that page waiting for its answer.
        QTimer.singleShot(0, self._show)
        return True, None


def _call(glance: Glance) -> str:
    """The names of the reader's decks go in it, and nothing in them can close the script."""
    return 'window.nadeshikoSync?.(' + ', '.join(json.dumps(each).replace('<', '\\u003c') for each in glance) + ');'
