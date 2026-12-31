"""
The reader's notes and cards, as Anki has them. Nothing here changes anything, nor decides what a card means: the site does.

Each function reads for a moment and in one go: call them from a round of work, on pieces of what `look` found.
"""

from __future__ import annotations

import re
import time
from collections import Counter
from collections.abc import Iterable, Iterator, Mapping, Sequence
from datetime import datetime, timedelta
from itertools import groupby
from typing import Any, NamedTuple

from anki.collection import Collection
from anki.utils import ids2str

from .answers import SUSPENDED

# The usual names of the fields, for the notes that don't have the one the reader chose. The same as on the site, in
# `useVocabulary.ts`.
WORD_FIELDS = (
    'Expression',
    'Word',
    'Vocab',
    'VocabKanji',
    'Vocabulary-Kanji',
    'TargetWord',
    'Term',
    'Key',
    'Front',
    'Kanji',
)
READING_FIELDS = (
    'Reading',
    'ExpressionReading',
    'VocabFurigana',
    'Vocabulary-Kana',
    'ExpressionFurigana',
    'WordReading',
    'Kana',
)
LONGEST_FIELD = 1000
NEARLY_ALL = 0.8

Query = Mapping[str, Any]
"""What the reader chose on the site: `decksQuery`, a search of Anki, `wordField` and `readingField`."""


class Note(NamedTuple):
    mark: int
    """It changes whenever the note or one of these cards does, whatever changed them."""
    cards: list[int]


def look(col: Collection, search: str) -> dict[int, Note]:
    """The notes that have cards in a search, with those cards."""
    wanted, notes = set(col.find_cards(search)), {}
    for card, note, changed, note_changed in col.db.execute(
        'select c.id, c.nid, c.mod, n.mod from cards c join notes n on n.id = c.nid order by c.nid, c.ord'
    ):
        if card in wanted:
            mark, cards = notes.get(note, (note_changed, []))
            notes[note] = Note(mark + changed, [*cards, card])
    return notes


def words(col: Collection, query: Query, cards: Iterable[int]) -> list[dict[str, Any]]:
    """For each note of these cards, its word and how well it is known. The same as in `useVocabulary.ts`."""
    names, found = field_names(col), []
    rows = col.db.all(
        'select c.nid, n.mid, n.flds, n.tags, c.queue, c.ivl, c.reps, c.lapses from cards c join notes n on n.id = c.nid '
        f'where c.id in {ids2str(cards)} order by c.nid, c.ord'
    )
    for note, its in groupby(rows, key=lambda row: row[0]):
        its = list(its)
        _, kind, fields, tags, *_ = its[0]
        word = word_in(names[kind], fields, query)
        # The card that says it best is the one furthest away, among those that still come up if there is any.
        suspended = [row for row in its if row[4] == SUSPENDED]
        active = its if len(suspended) == len(its) else [row for row in its if row[4] != SUSPENDED]
        *_, days, reps, _ = max(active, key=lambda row: row[5])
        found.append({
            'noteId': note,
            'rawWord': word.text,
            'rawReading': word.reading,
            'intervalDays': max(0, days),
            'reps': reps,
            'lapses': max(row[7] for row in its),
            'isLeech': 'leech' in tags.lower().split(),
            'cardCount': len(its),
            'suspendedCount': len(suspended),
            'suspended': len(suspended) == len(its),
        })
    return found


def studied(col: Collection, query: Query, cards: Iterable[int]) -> list[dict[str, Any]]:
    """
    The studied card of each note, as the site takes it (`AnkiCard`), without its history: see `with_history`. Of several,
    the first one that shows the word: only one history can be that of a word. The same as in `studyImport/anki.ts`.
    """
    names, found = field_names(col), []
    rows = col.db.all(
        'select c.nid, c.id, n.mid, n.guid, n.flds, c.ord, c.type, c.queue, '
        'case when c.odid <> 0 and c.odue <> 0 then c.odue else c.due end, c.ivl '
        f'from cards c join notes n on n.id = c.nid where c.id in {ids2str(cards)} and c.type <> 0 order by c.nid, c.ord'
    )
    for _, its in groupby(rows, key=lambda row: row[0]):
        its = list(its)
        _, _, kind, guid, fields, *_ = its[0]
        word = word_in(names[kind], fields, query)
        if len(its) > 1:
            fronts = [each['qfmt'] for each in col.models.get(kind)['tmpls']]
            its.sort(key=lambda row: not (row[5] < len(fronts) and _shows(fronts[row[5]], word.field)))
        _, card, *_, state, queue, due, days = its[0]
        number, reading = numbered(guid, fields)
        found.append({
            'id': card,
            'word': word.text,
            'reading': reading or word.reading,
            'wordId': number,
            'type': state,
            'queue': queue,
            'due': due,
            'interval': days,
        })
    return found


def with_history(col: Collection, cards: Iterable[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """These cards of `studied` with their answers, oldest first."""
    logs: dict[int, list[list[int]]] = {card['id']: [] for card in cards}
    for card, *answer in col.db.execute(
        f'select cid, id, ease, ivl, lastIvl, factor, time, type from revlog where cid in {ids2str(logs)} order by id'
    ):
        logs[card].append(answer)
    return [{name: value for name, value in card.items() if name != 'id'} | {'log': logs[card['id']]} for card in cards]


def day_zero(col: Collection) -> int:
    """The moment (ms) of noon on the day from which Anki counts. An hour more or less, with the clock change, is still that day."""
    today = datetime.fromtimestamp(col.sched.day_cutoff) - timedelta(days=1)
    noon = today.replace(hour=12, minute=0, second=0, microsecond=0)
    return int(noon.timestamp() - col.sched.today * 86_400) * 1000


def setup(col: Collection, cards: Iterable[int]) -> dict[str, Any]:
    """How the deck of most of these cards is set up. A preset that nobody has touched says nothing of the reader."""
    decks = Counter(col.db.list(f'select case when odid <> 0 then odid else did end from cards where id in {ids2str(cards)}'))
    deck = decks.most_common(1)[0][0]
    preset = col.decks.config_dict_for_deck_id(deck)
    names = ('fsrsParams7', 'fsrsParams6', 'fsrsParams5', 'fsrsWeights', 'desiredRetention', 'new', 'lapse')
    # The newest that this Anki knows, by what its presets have a place for: it is the one of a deck nobody has optimised.
    fsrs = 7 if 'fsrsParams7' in preset else 6
    return {
        'preset': {name: preset.get(name) for name in names} if preset.get('mod') else None,
        'retention': (col.decks.get(deck) or {}).get('desiredRetention'),
        'dayStartHour': col.get_config('rollover', 4),
        'fsrs': fsrs if col.get_config('fsrs', False) else False,
    }


def collection_names(col: Collection) -> dict[str, Any]:
    """For the reader to choose from on the site: decks, note types and their fields. And what it offers first."""
    decks = col.decks.all_names_and_ids(skip_empty_default=True, include_filtered=False)
    kinds: dict[str, list[str]] = {}
    for kind, field in col.db.execute(
        'select t.name, f.name from notetypes t join fields f on f.ntid = t.id order by t.id, f.ord'
    ):
        kinds.setdefault(kind, []).append(field)
    return {
        'decks': [deck.name for deck in decks],
        'noteTypes': [{'name': name, 'fields': fields} for name, fields in kinds.items()],
        'main': _main_deck(col, {deck.id: deck.name for deck in decks}),
        'fsrs': bool(col.get_config('fsrs', False)),
    }


def _main_deck(col: Collection, names: Mapping[int, str]) -> str | None:
    """
    The one the reader reviews most: that of last month's answers or, without them, that of the cards. It is not the deck
    that has all the others inside, but the one that has nearly all of that by itself.
    """
    home = 'case when c.odid then c.odid else c.did end'
    month = round((time.time() - 30 * 86_400) * 1000)
    answers = f'select {home}, count() from revlog r join cards c on c.id = r.cid where r.id > {month} and r.ease > 0 group by 1'
    size: Counter[str] = Counter()
    for deck, count in col.db.all(answers) or col.db.all(f'select {home}, count() from cards c group by 1'):
        name = names.get(deck, '')
        while name:
            size[name] += count
            name = name.rpartition('::')[0]
    main = ''
    while inside := [name for name in size if name.rpartition('::')[0] == main]:
        most = max(inside, key=size.__getitem__)
        if main and size[most] < NEARLY_ALL * size[main]:
            break
        main = most
    return main or None


class Word(NamedTuple):
    field: str
    text: str
    """All that its field has, as it is written there, and the same of its reading."""
    reading: str


def word_of(fields: Mapping[str, str], query: Query) -> Word:
    """
    The word of a note, whose fields are given by name: that of the first field of its kind that has one. In some decks,
    as in Core 2k, the one that other decks have for the word has a sentence.
    """

    def first(chosen: str | None, usual: Sequence[str]) -> str:
        written = [name for name in (chosen, *usual) if name in fields and fields[name].strip()]
        return next((name for name in written if _has_word(fields[name])), written[0] if written else '')

    field, reading = first(query['wordField'], WORD_FIELDS) or _guess(fields), first(query['readingField'], READING_FIELDS)
    return Word(field, fields.get(field, '')[:LONGEST_FIELD], fields.get(reading, '')[:LONGEST_FIELD])


def word_in(names: Sequence[str], fields: str, query: Query) -> Word:
    """The same, of a note as the collection keeps it."""
    return word_of(dict(zip(names, fields.split('\x1f'))), query)


JAPANESE = re.compile('[぀-ヿ㐀-鿿]')
LONGEST_WORD = 16
MARKED = re.compile(r'<(?:(?:b|strong|u)\b|span\b[^>]{0,200}?\bhighlight\b)[^>]*>([^<]+)</|\{\{c\d+::([^:}]+)', re.I)


def _has_word(value: str) -> bool:
    """Whether the site finds a word in a field: alone in its first line, or marked in a sentence. See `ankiCards.ts`."""
    lines = re.split('[\n、,;；/／]', _text(re.sub(r'</?(?:br|div|p|li)\b[^>]*>', '\n', value, flags=re.I)))
    line = next((''.join(line.split()) for line in lines if JAPANESE.search(line)), '')
    if line and len(line) <= LONGEST_WORD and not re.search('[。！？!?]', line):
        return True
    return any(JAPANESE.search(''.join(found)) for found in MARKED.findall(value))


SENTENCE = re.compile(r'[。、！？!?…,.\s]')


def _guess(fields: Mapping[str, str]) -> str:
    """With names of their own, the field in Japanese that looks most like a word. The same as in `ankiVocabField.ts`."""
    written = {name: _text(value) for name, value in fields.items() if JAPANESE.search(value)}
    looks = (name for name, text in written.items() if len(text) <= 10 and JAPANESE.search(text) and not SENTENCE.search(text))
    return next(looks, '') or min(written, key=lambda name: len(written[name]), default='')


def _text(value: str) -> str:
    value = re.sub(r'\[sound:[^\]]*\]', '', value)
    value = re.sub(r'<rt\b[^>]*>.*?</rt>', '', value, flags=re.I | re.S)
    return re.sub(r'\[[^\]]+\]', '', re.sub(r'<[^>]+>', ' ', value).replace('&nbsp;', ' ')).strip()


def numbered(guid: str, fields: str) -> tuple[int | None, str]:
    """The dictionary's number of the word, and its reading, in the notes that carry them: ours and those of Jiten."""
    if ours := re.match(r'nadeshiko:(\d+):([^:]+)', guid):
        return int(ours[1]), ours[2]
    jiten = re.search(r'<!--\s*jiten:(\d+):\d+\s*-->', fields, re.I)
    return (int(jiten[1]) if jiten else None), ''


def _shows(front: str, field: str) -> bool:
    """Whether the front of a card shows a field, whatever filter it goes through."""
    return any(each.split(':')[-1].strip() == field for each in re.findall(r'\{\{([^{}#^/][^{}]*)\}\}', front))


def field_names(col: Collection) -> dict[int, list[str]]:
    names: dict[int, list[str]] = {}
    for kind, name in col.db.execute('select ntid, name from fields order by ntid, ord'):
        names.setdefault(kind, []).append(name)
    return names


def pieces(values: Iterable[Any], size: int) -> Iterator[list[Any]]:
    values = list(values)
    return (values[start : start + size] for start in range(0, len(values), size))
