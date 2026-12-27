"""
The deck's place in the window: how it goes, and the syncs that brought answers, each of which can be taken back.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

from anki.collection import Collection, OpChanges
from aqt import mw
from aqt.operations import CollectionOp, QueryOp
from aqt.qt import QAbstractItemView, QHBoxLayout, QLabel, QListWidget, QListWidgetItem, QPushButton, Qt, QVBoxLayout, QWidget, qconnect
from aqt.utils import askUser, showWarning, tooltip

from .jobs import free
from .journal import Journal, Sync, back_up
from .texts import problem, say

ROWS = 7


def add_texts(layout: QVBoxLayout, *labels: QLabel) -> None:
    """Plain ones, as long as they have to be."""
    for label in labels:
        label.setTextFormat(Qt.TextFormat.PlainText)
        label.setWordWrap(True)
        layout.addWidget(label)


def write(label: QLabel, text: str) -> None:
    """One without a text takes no room."""
    label.setText(text)
    label.setVisible(bool(text))


@dataclass
class DeckNews:
    """What the rounds know, for the window."""

    name: str
    says: str


class DeckPanel(QWidget):
    def __init__(
        self,
        parent: QWidget,
        news: Callable[[], DeckNews | None],
        journal: Journal,
        ring: Callable[[], None],
        clock: Callable[[int], str],
    ) -> None:
        """`ring()` asks for a round."""
        super().__init__(parent)
        self._news, self._journal, self._ring, self._clock = news, journal, ring, clock
        self._seen = -1
        self._syncs: list[Sync] = []
        self.name, self.text, self.heading = (QLabel(self) for _ in range(3))
        self.list = QListWidget(self)
        self.list.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        self.list.setWordWrap(True)
        self.list.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.heading.setBuddy(self.list)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 6, 0, 0)
        font = self.name.font()
        font.setBold(True)
        self.name.setFont(font)
        add_texts(layout, self.name, self.text, self.heading)
        layout.addWidget(self.list)
        row = QHBoxLayout()
        layout.addLayout(row)
        self.button = QPushButton(say('take_back'), self)
        qconnect(self.button.clicked, lambda _: self._take_back())
        row.addWidget(self.button)
        row.addStretch()
        qconnect(self.list.itemSelectionChanged, self._chosen)

    def refresh(self) -> None:
        """Several times in a second: only what is in memory."""
        news = self._news()
        if self._seen != self._journal.changes:
            self._seen = self._journal.changes
            self._look()
        self.setVisible(bool(news or self._syncs))
        write(self.name, news.name if news else '')
        write(self.text, news.says if news else '')
        write(self.heading, say('syncs') if self._syncs else '')
        self.list.setVisible(bool(self._syncs))
        self.button.setVisible(bool(self._syncs))

    def _look(self) -> None:
        """Which syncs there are, and whether the reader still has them in Anki."""

        def read(col: Collection) -> list[Sync]:
            syncs = self._journal.syncs()
            for sync in syncs:
                sync.there = sync.is_there(col)
            return syncs

        def found(syncs: list[Sync]) -> None:
            self._syncs = syncs
            self._fill()

        QueryOp(parent=self, op=read, success=found).failure(lambda error: None).run_in_background()

    def _fill(self) -> None:
        self.list.clear()
        for sync in self._syncs:
            line = say('sync_line', when=self._clock(sync.number // 1000), n=len(sync.answers))
            item = QListWidgetItem(line if sync.there else f'{line} · {say("not_there")}')
            if not sync.there:
                item.setFlags(Qt.ItemFlag.NoItemFlags)
            self.list.addItem(item)
        self.list.setFixedHeight(self.list.fontMetrics().height() * min(self.list.count(), ROWS) + 12)
        self._chosen()

    def _chosen(self) -> None:
        self.button.setEnabled(bool(self.list.selectedItems()))

    def _take_back(self) -> None:
        if not free():
            return
        sync = self._syncs[self.list.currentRow()]
        sure = say('take_back_sure', n=len(sync.answers))
        if sync.is_elsewhere(mw.col):
            sure += '\n\n' + say('take_back_elsewhere')
        if not askUser(sure, parent=self, defaultno=True, title=say('take_back')):
            return
        folder = mw.pm.backupFolder()

        def take(col: Collection) -> OpChanges:
            if not sync.is_there(col):  # undone with Ctrl+Z since the list was made
                self._journal.changes += 1
                return OpChanges()
            back_up(col, folder)
            return self._journal.take_back(col, sync)

        def done(_: object) -> None:
            tooltip(say('taken_back'), parent=self)
            self._ring()

        def failed(error: Exception) -> None:
            showWarning(problem(error), parent=self, title=say('take_back'))

        CollectionOp(parent=self, op=take).success(done).failure(failed).run_in_background()
