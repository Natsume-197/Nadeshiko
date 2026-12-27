"""
The add-on's own window: who is connected, what it did last, and the few things it can be asked. The rest is on the site.
"""

from __future__ import annotations

from collections.abc import Callable

import aqt
from aqt import mw
from aqt.qt import (
    QAction,
    QCheckBox,
    QDateTime,
    QDialog,
    QHBoxLayout,
    QLabel,
    QLayout,
    QLocale,
    QPushButton,
    Qt,
    QTimer,
    QVBoxLayout,
    QWidget,
    qconnect,
)
from aqt.utils import askUser, disable_help_button

from .account import Account
from .choices import PROGRESS, TOOLBAR, choose, is_on
from .panel import DeckPanel, add_texts, write
from .server import OURS
from .texts import say

NAME = 'Nadeshiko'


class Window(QDialog):
    # Anki closes by itself, on its way out, the windows that say this.
    silentlyClose = True

    def __init__(
        self,
        account: Account,
        last: Callable[[], str],
        sync: Callable[[], None],
        settings: Callable[[], None],
        panel: Callable[[QWidget], DeckPanel],
        progress: Callable[[], None],
    ) -> None:
        """`last()` says how it goes. `settings()` opens the page of the site. `progress()` shows the panel under the decks or takes
        it away."""
        super().__init__(mw, Qt.WindowType.Window)
        self._account, self._last = account, last
        disable_help_button(self)
        self.title, self.text, self.code, self.problem = (QLabel(self) for _ in range(4))
        self._larger(self.title, 1.35)
        self._larger(self.code, 2.6)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 20)
        layout.setSpacing(12)
        # Its size is that of what it says, which changes while it is open.
        layout.setSizeConstraint(QLayout.SizeConstraint.SetFixedSize)
        self.title.setMinimumWidth(420)
        add_texts(layout, self.title, self.text, self.code, self.problem)
        self.code.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.code.setTextInteractionFlags(Qt.TextInteractionFlag.TextSelectableByMouse)
        self.deck = panel(self)
        layout.addWidget(self.deck)
        self.toolbar, self.progress = QCheckBox(say('in_toolbar'), self), QCheckBox(say('under_decks'), self)
        # The second is also in the settings of the panel, which can only be opened while it is there.
        for box, name, draw in ((self.toolbar, TOOLBAR, mw.toolbar.draw), (self.progress, PROGRESS, progress)):
            box.setChecked(is_on(name))
            qconnect(box.toggled, lambda on, name=name, draw=draw: (choose(name, on), draw()))
            layout.addWidget(box)
        row = QHBoxLayout()
        layout.addLayout(row)
        self.buttons = {
            name: QPushButton(say(name), self)
            for name in ('connect', 'open_again', 'cancel', 'sync', 'settings', 'disconnect')
        }
        does = (account.connect, account.open_page, account.cancel, sync, settings, self._disconnect)
        for button, act in zip(self.buttons.values(), does):
            qconnect(button.clicked, lambda _, act=act: (act(), self.refresh()))
            row.addWidget(button)
        # It looks for itself instead of being told: it is open for a moment, and nobody has to know whether it is.
        look = QTimer(self)
        qconnect(look.timeout, self.refresh)
        look.start(300)
        self.refresh()

    def refresh(self) -> None:
        account = self._account
        site = account.server.site
        self.setWindowTitle(NAME if site == OURS.site else f'{NAME} · {site.partition("//")[2]}')
        if account.code:
            self._show(say('code_title'), say('code_about'), 'open_again', 'cancel')
        elif account.key:
            self._show(say('connected', name=account.name), self._last(), 'sync', 'settings', 'disconnect')
        else:
            self._show(say('connect_title'), say('connect_about'), 'connect')
        self.buttons['connect'].setEnabled(not account.linking)
        write(self.code, account.code)
        write(self.problem, account.problem)
        self.deck.refresh()

    def _show(self, title: str, text: str, *buttons: str) -> None:
        write(self.title, title)
        write(self.text, text)
        for name, button in self.buttons.items():
            button.setVisible(name in buttons)

    def _larger(self, label: QLabel, times: float) -> None:
        font = label.font()
        font.setPointSizeF(font.pointSizeF() * times)
        font.setBold(True)
        label.setFont(font)

    def _disconnect(self) -> None:
        if askUser(say('disconnect_sure'), parent=self, title=NAME):
            self._account.disconnect()

    def closeEvent(self, event: object) -> None:
        aqt.dialogs.markClosed(NAME)
        self.deleteLater()

    def reject(self) -> None:
        self.close()


def put_in_menus(make: Callable[[], Window]) -> None:
    """In Tools. Anki keeps one at a time, and closes it."""

    def create() -> Window:
        window = make()
        window.show()
        return window

    def show() -> None:
        aqt.dialogs.open(NAME)

    aqt.dialogs.register_dialog(NAME, create)
    action = QAction(NAME, mw)
    qconnect(action.triggered, show)
    mw.form.menuTools.addAction(action)


def clock(at: int) -> str:
    """A date and time as they are written in the language of Anki."""
    return QLocale().toString(QDateTime.fromSecsSinceEpoch(at), QLocale.FormatType.ShortFormat)
