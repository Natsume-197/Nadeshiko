"""
What the panel under the decks shows, which its gear opens: whether it is there, which anime, in which order and how many.
Each thing is done as soon as it is chosen, and seen behind this window.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from functools import partial
from typing import Any

from aqt import mw
from aqt.qt import (
    QButtonGroup,
    QCheckBox,
    QComboBox,
    QDialog,
    QDialogButtonBox,
    QFormLayout,
    QGroupBox,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QRadioButton,
    Qt,
    QTimer,
    QVBoxLayout,
    qconnect,
)
from aqt.utils import disable_help_button

from .choices import CHOICES, PROGRESS, choose, chosen, is_on
from .jobs import aside
from .panel import write
from .progress import MOST_PINS, Progress
from .texts import problem, say

TYPING, TICKING = 300, 1000
"""Milliseconds without another key, or another title, before the site is asked."""


class Choosing(QDialog):
    # Anki closes by itself, on its way out, the windows that say this.
    silentlyClose = True

    def __init__(
        self,
        progress: Progress,
        look_for: Callable[[str], Mapping[str, Any]],
        draw: Callable[[], None],
        ask: Callable[[], None],
    ) -> None:
        """
        `look_for(text)` waits for the site and gives the titles with that name, or the reader's own without one. `draw()`
        draws the panel again, and `ask()` asks the site for what it shows now.
        """
        super().__init__(mw, Qt.WindowType.Window)
        self._progress, self._look_for, self._ask = progress, look_for, ask
        self._looks = 0
        self.setWindowTitle(say('progress'))
        self.setWindowModality(Qt.WindowModality.WindowModal)
        disable_help_button(self)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(20, 16, 20, 16)
        layout.setSpacing(12)
        self.shown = QCheckBox(say('under_decks'), self)
        self.shown.setChecked(is_on(PROGRESS))
        layout.addWidget(self.shown)

        self.which = QGroupBox(say('which'), self)
        layout.addWidget(self.which)
        inside = QVBoxLayout(self.which)
        now = chosen('progressFrom')
        if now == 'auto':
            now = (progress.answer or {}).get('from', 'decks')
        self.of, group = {}, QButtonGroup(self)
        for name in ('decks', 'watching', 'pinned'):
            button = self.of[name] = QRadioButton(say(f'from_{name}'), self)
            button.setChecked(name == now)
            group.addButton(button)
            inside.addWidget(button)
        self.search, self.list, self.told = QLineEdit(self), QListWidget(self), QLabel(self)
        self.search.setPlaceholderText(say('look_for'))
        self.search.setClearButtonEnabled(True)
        self.list.setMinimumSize(400, 210)
        self.told.setWordWrap(True)
        for each in (self.search, self.list, self.told):
            inside.addWidget(each)

        self.how = QGroupBox(say('how'), self)
        layout.addWidget(self.how)
        form = QFormLayout(self.how)
        self.order, self.rows = QComboBox(self), QComboBox(self)
        for value in CHOICES['progressOrder']:
            self.order.addItem(say(f'by_{value}'), value)
        for value in CHOICES['progressRows']:
            self.rows.addItem(str(value) if value else say('all_of_them'), value)
        form.addRow(say('order'), self.order)
        form.addRow(say('rows'), self.rows)
        for box, name in ((self.order, 'progressOrder'), (self.rows, 'progressRows')):
            box.setCurrentIndex(box.findData(chosen(name)))
            qconnect(box.currentIndexChanged, lambda _, box=box, name=name: (choose(name, box.currentData()), draw()))

        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Close, self)
        qconnect(buttons.rejected, self.close)
        layout.addWidget(buttons)

        # The one that has just been written or ticked is the only one worth asking about.
        self._typing, self._ticking = QTimer(self), QTimer(self)
        for timer, wait, act in ((self._typing, TYPING, self._look), (self._ticking, TICKING, ask)):
            timer.setSingleShot(True)
            timer.setInterval(wait)
            qconnect(timer.timeout, act)
        qconnect(self.shown.toggled, lambda on: (choose(PROGRESS, on), self._settle(), draw()))
        qconnect(self.search.textChanged, lambda _: self._typing.start())
        qconnect(self.list.itemChanged, self._ticked)
        for name, button in self.of.items():
            qconnect(button.toggled, partial(self._from, name))
        self._settle()

    def _settle(self) -> None:
        """Only what can be chosen now."""
        on, pins = self.shown.isChecked(), self.of['pinned'].isChecked()
        self.which.setEnabled(on)
        self.how.setEnabled(on)
        for each in (self.search, self.list):
            each.setVisible(pins)
        write(self.told, '')
        if on and pins and not self.list.count():
            self._look()

    def _from(self, name: str, on: bool) -> None:
        if on:
            choose('progressFrom', name)
            self._settle()
            self.adjustSize()
            self._ask()

    def _look(self) -> None:
        text = self.search.text().strip()
        self._looks += 1
        mine = self._looks
        if not text:
            self._show([])  # theirs, which need no network

        def came(answer: Mapping[str, Any] | None) -> None:
            if mine == self._looks:
                self._show((answer or {}).get('titles', []), text)

        def failed(error: Exception) -> None:
            if mine == self._looks:
                write(self.told, problem(error))

        aside(partial(self._look_for, text), came, failed)

    def _show(self, titles: list[Mapping[str, str]], text: str = '') -> None:
        pins = self._progress.pins
        have = {each['id'] for each in pins}
        # The pinned ones first, to take them away; among the ones that were looked for, where they come.
        titles = titles if text else [*pins, *(each for each in titles if each['id'] not in have)]
        self.list.blockSignals(True)
        self.list.clear()
        for title in titles:
            item = QListWidgetItem(title['title'], self.list)
            item.setData(Qt.ItemDataRole.UserRole, title['id'])
            item.setFlags(Qt.ItemFlag.ItemIsEnabled | Qt.ItemFlag.ItemIsSelectable | Qt.ItemFlag.ItemIsUserCheckable)
            item.setCheckState(Qt.CheckState.Checked if title['id'] in have else Qt.CheckState.Unchecked)
        self.list.blockSignals(False)
        write(self.told, '' if titles or not text else say('no_title'))

    def _ticked(self, item: QListWidgetItem) -> None:
        which = item.data(Qt.ItemDataRole.UserRole)
        pins = [each for each in self._progress.pins if each['id'] != which]
        if item.checkState() == Qt.CheckState.Checked:
            if len(pins) == MOST_PINS:
                self.list.blockSignals(True)
                item.setCheckState(Qt.CheckState.Unchecked)
                self.list.blockSignals(False)
                return write(self.told, say('most_pins', n=MOST_PINS))
            pins.append({'id': which, 'title': item.text()})
        write(self.told, '')
        self._progress.pin(pins)
        self._ticking.start()

    def closeEvent(self, event: object) -> None:
        if self._ticking.isActive():
            self._ticking.stop()
            self._ask()
        self._looks += 1
        self.deleteLater()

    def reject(self) -> None:
        self.close()
