"""
Our name among the links at the top of Anki, before the one of its sync. Its dot says how it goes, and pressing it opens
our window. While reviewing there is no dot: nothing of ours calls for attention then. The reader can take it away in our
window, which stays in the Tools menu.

`put_in_toolbar(look, show)`: `look()` says how it goes, from what is in memory; `show()` opens the window.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any, NamedTuple

from aqt import gui_hooks, mw
from aqt.qt import QTimer, qconnect
from aqt.toolbar import Toolbar, TopToolbar

from .choices import TOOLBAR, is_on
from .window import NAME

ID = 'nadeshiko'
EVERY = 1000
"""Milliseconds between two looks."""


class Glance(NamedTuple):
    state: str
    """`off`, `starting`, `waits` or `ready`: see STYLE. With any other there is no dot."""
    says: str = ''


# The dot is beside the name without taking room, so nothing moves when it goes. The colors are Anki's own, for its light
# and its dark. `off` is also hollow, for whoever does not tell red from green.
STYLE = '''<style>
#nadeshiko { position: relative; }
#nadeshiko::after { position: absolute; top: calc(50% - 3px); margin-inline-start: 4px; box-sizing: border-box; width: 7px;
  height: 7px; border-radius: 50%; border: 2px solid var(--dot); background: var(--dot); }
#nadeshiko[data-state=starting]::after { content: ''; --dot: var(--fg-subtle); }
#nadeshiko[data-state=ready]::after { content: ''; --dot: var(--state-review); }
#nadeshiko[data-state=waits]::after { content: ''; --dot: var(--flag-2); }
#nadeshiko[data-state=off]::after { content: ''; --dot: var(--accent-danger); background: none; }
</style>'''
SCRIPT = '''<script>
window.nadeshikoGoes = (state, says) => {
  const link = document.getElementById('nadeshiko');
  if (!link) return;
  link.dataset.state = state;
  link.title = says;
  link.ariaLabel = [link.textContent, says].filter(Boolean).join('. ');
};
%s
</script>'''


class _Link:
    def __init__(self, look: Callable[[], Glance], show: Callable[[], None]) -> None:
        self._look, self._show = look, show
        self._shown: Glance | None = None
        gui_hooks.top_toolbar_did_init_links.append(self._add)
        gui_hooks.webview_will_set_content.append(self._dress)
        gui_hooks.state_did_change.append(lambda new, old: self._refresh())
        # Like the window, it looks for itself instead of being told.
        timer = QTimer(mw)
        qconnect(timer.timeout, self._refresh)
        timer.start(EVERY)

    def _add(self, links: list[str], toolbar: Toolbar) -> None:
        if not is_on(TOOLBAR):
            return
        # A window opened from inside a message of a page leaves that page waiting for its answer.
        link = toolbar.create_link(ID, NAME, lambda: QTimer.singleShot(0, self._show), id=ID)
        # Another add-on may have taken Anki's away.
        links.insert(next((n for n, each in enumerate(links) if 'id="sync"' in each), len(links)), link)

    def _dress(self, page: Any, context: object) -> None:
        if isinstance(context, TopToolbar):
            self._shown = self._now()
            page.head += STYLE
            page.body += SCRIPT % _call(self._shown)

    def _now(self) -> Glance:
        return Glance('') if mw.state == 'review' else self._look()

    def _refresh(self) -> None:
        if (glance := self._now()) != self._shown:
            self._shown = glance
            mw.toolbar.web.eval(_call(glance))


def put_in_toolbar(look: Callable[[], Glance], show: Callable[[], None]) -> None:
    _Link(look, show)


def _call(glance: Glance) -> str:
    """The names of the reader's decks go in it, and nothing in them can close the script."""
    return 'window.nadeshikoGoes?.(' + ', '.join(json.dumps(each).replace('<', '\\u003c') for each in glance) + ');'
