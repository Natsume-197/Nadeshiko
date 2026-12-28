"""
The window with another scene: its picture, the sentence with the word marked, its translation and its sound.

`Preview(store, ask, get, use)`: `ask(seen)` brings more scenes, `get(url)` a file, and both wait for the network, in a
thread of their own; `use(scene, files, done, failed)` puts the scene in the note, from the main thread.
"""

from __future__ import annotations

import base64
import html
import json
import re
import shutil
import tempfile
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from anki.sound import SoundOrVideoTag
from aqt import mw
from aqt.qt import QByteArray, QDialog, QDialogButtonBox, QKeySequence, QShortcut, Qt, QVBoxLayout, qconnect
from aqt.sound import av_player
from aqt.utils import disable_help_button
from aqt.webview import AnkiWebView

from .client import SiteError
from .jobs import aside
from .store import Store
from .texts import problem, say

Scene = Mapping[str, Any]

STYLE = '''<style>
body { margin: 0; padding: 12px 16px; text-align: center; font-size: 16px; }
img { max-width: 100%; max-height: 48vh; border-radius: 8px; }
#sentence { font-size: 26px; line-height: 1.9; margin: 12px 0 4px; }
#sentence b { color: var(--fg-link); font-weight: inherit; }
rt { font-size: 55%; }
#where, #told { color: var(--fg-subtle); }
#told { margin-bottom: 12px; }
#where { font-size: 13px; margin-top: 10px; }
[hidden] { display: none; }
</style>'''

BODY = '''<div id="told" role="status"></div>
<div id="scene" hidden>
<img id="picture" alt=""><div id="sentence" lang="ja"></div><div id="translation"></div><div id="where"></div>
</div>
<script>
function tell(text, over) { told.textContent = text; told.hidden = !text; scene.hidden = !!text && !over; }
function show(page) {
  picture.src = page.picture; picture.hidden = !page.picture;
  sentence.innerHTML = page.sentence;
  translation.textContent = page.translation; where.textContent = page.where;
  tell('');
}
</script>'''


class Preview(QDialog):
    # Anki closes by itself, on its way out, the windows that say this.
    silentlyClose = True

    def __init__(
        self,
        store: Store,
        ask: Callable[[list[str]], list[Scene]],
        get: Callable[[str], bytes],
        use: Callable[[Scene, dict[str, bytes], Callable[[], None], Callable[[Exception], None]], None],
        back: Callable[[], None] | None = None,
    ) -> None:
        """`back` puts back the scene the note had, when we changed it before. `store` remembers the window's size."""
        super().__init__(mw, Qt.WindowType.Window)
        self._store, self._ask, self._get, self._use = store, ask, get, use
        self._waiting: list[Scene] = []
        self._seen: list[str] = []
        self._scene: Scene | None = None
        self._files: dict[str, bytes] = {}
        self._sound: str | None = None
        self.closed = False
        """The reader wants nothing of what is still on its way."""
        self._folder = Path(tempfile.mkdtemp(prefix='nadeshiko-'))
        self.setWindowTitle(say('scene'))
        # Otherwise the card behind could be answered, and the keys of the study screen would work.
        self.setWindowModality(Qt.WindowModality.WindowModal)
        disable_help_button(self)
        self.web = AnkiWebView(self)
        self.web.stdHtml(BODY, head=STYLE, context=self)
        buttons = QDialogButtonBox(self)
        role = QDialogButtonBox.ButtonRole
        self.use_button = buttons.addButton(say('use'), role.AcceptRole)
        self.another_button = buttons.addButton(say('another'), role.ActionRole)
        self.sound_button = buttons.addButton(say('sound'), role.ActionRole)
        self.back_button = buttons.addButton(say('back'), role.ResetRole) if back else None
        buttons.addButton(QDialogButtonBox.StandardButton.Close)
        self.use_button.setDefault(True)
        qconnect(self.use_button.clicked, self._take)
        qconnect(self.another_button.clicked, self._next)
        qconnect(self.sound_button.clicked, self.play)
        if back and self.back_button:
            qconnect(self.back_button.clicked, lambda: (self.close(), back()))
        qconnect(buttons.rejected, self.close)
        # The keys that Anki itself uses to replay a sound and to go on.
        qconnect(QShortcut(QKeySequence('R'), self).activated, self.play)
        qconnect(QShortcut(QKeySequence('N'), self).activated, self.another_button.click)
        layout = QVBoxLayout(self)
        layout.addWidget(self.web, 1)
        layout.addWidget(buttons)
        self.resize(620, 620)
        self.restoreGeometry(QByteArray.fromHex(store.get('window', '').encode()))
        self._next()

    def _next(self) -> None:
        """The next scene with its files, so that using it is immediate and needs no network."""
        self._ready(False)
        self._tell(say('looking'))

        def look() -> tuple[Scene | None, dict[str, bytes]]:
            self._waiting = self._waiting or self._ask(self._seen)
            if not self._waiting:
                return None, {}
            scene = self._waiting.pop(0)
            self._seen.append(scene['id'])
            try:
                return scene, {file['name']: self._get(file['url']) for file in scene['media']}
            except SiteError as error:
                # Without network it waits for the next time. One that has lost a file would come up again and again.
                if not error.status:
                    self._waiting.insert(0, scene)
                raise

        aside(look, self._found, self._not_found)

    def _found(self, found: tuple[Scene | None, dict[str, bytes]]) -> None:
        if self.closed:
            return
        self._scene, self._files = found
        if not self._scene:
            return self._stop(say('none'))
        self.web.eval(f'show({json.dumps(self._page(self._scene))});')
        self._sound = self._to_disk(self._scene['sound'])
        self._ready(True)
        self.play()

    def _page(self, scene: Scene) -> dict[str, str]:
        picture = self._files.get(scene['picture'])
        return {
            'picture': f'data:image/webp;base64,{base64.b64encode(picture).decode()}' if picture else '',
            'sentence': furigana(scene['reading'] or scene['sentence']),
            'translation': next((text for text in scene['translations'].values() if text), ''),
            'where': ' · '.join(part for part in (scene['title'], _place(scene), scene['time']) if part),
        }

    def _to_disk(self, name: str) -> str | None:
        """Anki's player only takes files. The name comes from outside: only its end is used."""
        if name not in self._files:
            return None
        path = self._folder / f'{len(self._seen)}{Path(name).suffix}'
        path.write_bytes(self._files[name])
        return str(path)

    def play(self) -> None:
        if self._sound:
            av_player.stop_and_clear_queue()
            av_player.play_tags([SoundOrVideoTag(filename=self._sound)])

    def _take(self) -> None:
        if self._scene:
            self._ready(False)
            self._use(self._scene, self._files, self._used, self._not_used)

    def _used(self) -> None:
        if not self.closed:
            self.close()

    def _not_used(self, error: Exception) -> None:
        """The scene stays, to try again: it would not come up a second time."""
        if not self.closed:
            self._tell(problem(error), over=True)
            self._ready(True)

    def _tell(self, text: str, over: bool = False) -> None:
        """In the place of the scene, or `over` it."""
        self.web.eval(f'tell({json.dumps(text)}, {json.dumps(over)});')

    def _not_found(self, error: Exception) -> None:
        if not self.closed:
            self._stop(problem(error))

    def _stop(self, text: str) -> None:
        self._scene = self._sound = None
        self._tell(text)
        self.another_button.setEnabled(True)

    def _ready(self, on: bool) -> None:
        self.use_button.setEnabled(on)
        self.another_button.setEnabled(on)
        self.sound_button.setEnabled(on and bool(self._sound))

    def closeEvent(self, event: Any) -> None:
        self._end()
        super().closeEvent(event)

    def reject(self) -> None:
        self.close()

    def _end(self) -> None:
        if not self.closed:
            self.closed = True
            self._store.set(window=self.saveGeometry().toHex().data().decode())
            if self._sound:
                av_player.stop_and_clear_queue()
            shutil.rmtree(self._folder, ignore_errors=True)
            self.web.cleanup()
            self.deleteLater()


def _place(scene: Scene) -> str:
    """Nothing in a film."""
    return scene['chapter'] or ('' if scene['episode'] is None else say('episode', n=scene['episode']))


def furigana(text: str) -> str:
    """`<b> 猫[ねこ]</b>がいる。` as HTML. The marks of the word are the only ones that pass."""
    safe = html.escape(text, quote=False).replace('&lt;b&gt;', '<b>').replace('&lt;/b&gt;', '</b>')
    return re.sub(r' ?([^ \[\]<>]+)\[([^\]]*)\]', r'<ruby>\1<rt>\2</rt></ruby>', safe)
