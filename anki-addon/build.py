"""
Makes the file that Anki installs: python3 build.py <folder to leave it in>

Only what PACKED names goes in, so nothing that was left around travels with it: Anki's `meta.json` with somebody's
settings, `user_files`, `__pycache__`, a test. A module that is not in the list stops everything instead of failing in
the reader's Anki.
"""

from __future__ import annotations

import ast
import json
import sys
import zipfile
from pathlib import Path

SOURCE = Path(__file__).resolve().parent / 'nadeshiko'
PACKED = (
    'LICENSE',
    'config.json',
    'config.schema.json',
    'logo.png',
    'manifest.json',
    '__init__.py',
    'account.py',
    'addon.py',
    'answers.py',
    'cards.py',
    'change.py',
    'choices.py',
    'choosing.py',
    'client.py',
    'days.py',
    'deck.py',
    'drawing.py',
    'files.py',
    'fsrs.py',
    'jobs.py',
    'journal.py',
    'kept.py',
    'leave.py',
    'listing.py',
    'log.py',
    'names.py',
    'notes.py',
    'own.py',
    'panel.py',
    'preview.py',
    'progress.py',
    'reviews.py',
    'scenes.py',
    'server.py',
    'store.py',
    'texts.py',
    'toolbar.py',
    'underdecks.py',
    'waiting.py',
    'window.py',
    'words.py',
)
OLDEST_PYTHON = (3, 9)


def build(folder: Path, source: Path = SOURCE) -> Path:
    if forgotten := {path.name for path in source.glob('*.py')} - set(PACKED):
        raise SystemExit(f'not in PACKED: {", ".join(sorted(forgotten))}')
    manifest = json.loads((source / 'manifest.json').read_text(encoding='utf8'))
    folder.mkdir(parents=True, exist_ok=True)
    package = folder / f'{manifest["package"]}-{manifest["human_version"]}.ankiaddon'
    with zipfile.ZipFile(package, 'w', zipfile.ZIP_DEFLATED) as file:
        for name in PACKED:
            if name.endswith('.py'):
                ast.parse((source / name).read_text(encoding='utf8'), name, feature_version=OLDEST_PYTHON)
            file.write(source / name, name)
    return package


if __name__ == '__main__':
    print(build(Path(sys.argv[1])))
