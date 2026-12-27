from __future__ import annotations

import base64
import re
import unittest
import unittest.mock
from importlib.util import find_spec

from support import DAY, Case, Site
from nadeshiko.client import SiteError

if HAS_ANKI := bool(find_spec('aqt')):
    from aqt.qt import QBuffer, QImage, QIODevice
    from nadeshiko import underdecks
    from nadeshiko.progress import COVER, MOST_PINS, Progress, last_days

NOW = 1_800_000_000
CUTOFF = NOW + 3600


def title(name: str, words: float, **more: object) -> dict:
    return {
        'id': name, 'title': name, 'url': f'https://nadeshiko.co/media/{name}', 'cover': f'https://cdn.test/{name}.webp', 'words': words,
        'wordsUp': 1.5, 'unique': 60.0, 'uniqueUp': None, 'sentences': 40.4, 'nearly': 25.0, **more,
    }


def answer(*titles: dict, **more: object) -> dict:
    return {
        'known': 1200, 'history': [[NOW - 9 * DAY, 1100], [NOW - DAY, 1150], [NOW, 1200]], 'from': 'decks', 'titles': list(titles),
        'pending': False, 'page': 'https://nadeshiko.co/study#show', **more,
    }


def picture(wide: int, high: int) -> bytes:
    image, buffer = QImage(wide, high, QImage.Format.Format_RGB32), QBuffer()
    image.fill(0xFF3366)
    buffer.open(QIODevice.OpenModeFlag.WriteOnly)
    image.save(buffer, 'PNG')
    return bytes(buffer.data())


@unittest.skipUnless(HAS_ANKI, 'only the library of Anki is here')
class Days(unittest.TestCase):
    def grew(self, history: list, known: int = 1200, now: int = NOW, cutoff: int = CUTOFF) -> list[int]:
        return [day.grew for day in last_days(history, known, cutoff, now)]

    def test_each_day_has_what_it_added(self) -> None:
        ends = lambda days: CUTOFF - days * DAY
        history = [[ends(20), 1000], [ends(7) - 1, 1010], [ends(7), 1030], [ends(3), 1025], [ends(1) + 5, 1190]]
        self.assertEqual(self.grew(history), [20, 0, 0, 0, -5, 0, 175])

    def test_who_has_just_begun_has_only_their_days(self) -> None:
        self.assertEqual(self.grew([]), [])
        self.assertEqual(self.grew([[NOW - 60, 1150]]), [50])
        self.assertEqual(self.grew([[NOW - 2 * DAY, 1000], [NOW - DAY, 1100]]), [0, 100, 100])

    def test_the_days_go_on_while_anki_is_offline(self) -> None:
        history = [[NOW - 9 * DAY, 1100], [NOW, 1200]]
        self.assertEqual(self.grew(history), [0, 0, 0, 0, 0, 0, 100])
        self.assertEqual(self.grew(history, now=NOW + 2 * DAY), [0, 0, 0, 0, 100, 0, 0])
        self.assertEqual(last_days(history, 1200, CUTOFF, NOW + 2 * DAY)[-1].ends, CUTOFF + 2 * DAY)


@unittest.skipUnless(HAS_ANKI, 'only the library of Anki is here')
class Asking(Case):
    def setUp(self) -> None:
        super().setUp()
        self.told = 0
        self.progress = Progress(self.sent, self.tell)
        self.fetched: list[str] = []

    def tell(self) -> None:
        self.told += 1

    def fetch(self, url: str) -> bytes:
        self.fetched.append(url)
        if 'lost' in url:
            raise SiteError(404, '')
        return b'nothing' if 'broken' in url else picture(460, 650)

    def test_it_is_kept_with_small_covers_that_come_once(self) -> None:
        site = Site(progress=answer(title('a', 90), title('lost', 80), title('broken', 70)))
        self.assertFalse(self.progress.ask(site, self.fetch, 'auto', CUTOFF))
        self.assertEqual(self.told, 2)
        self.progress.ask(site, self.fetch, 'auto', CUTOFF)
        self.assertEqual((self.told, self.fetched.count('https://cdn.test/a.webp'), self.fetched.count('https://cdn.test/lost.webp')), (2, 1, 2))
        cover = QImage.fromData(base64.b64decode(self.progress.cover(title('a', 90))))
        self.assertEqual((cover.width(), cover.height()), COVER)
        self.assertIsNone(self.progress.cover(title('broken', 70)))
        site.answers['progress'] = answer(title('b', 90))
        self.progress.ask(site, self.fetch, 'auto', CUTOFF)
        self.assertEqual(list(self.sent.get('covers')), ['https://cdn.test/b.webp'])

    def test_it_asks_for_what_they_have_chosen(self) -> None:
        site = Site()  # as one that does not have this yet and has nothing to say
        self.progress.pin([{'id': f'p{n}', 'title': 'x', 'more': 1} for n in range(MOST_PINS + 5)])
        self.assertEqual((len(self.progress.pins), self.progress.pins[0]), (MOST_PINS, {'id': 'p0', 'title': 'x'}))
        self.progress.pin([{'id': 'p1', 'title': 'x'}, {'id': 'p2', 'title': 'y'}])
        for which in ('auto', 'watching', 'pinned'):
            self.assertFalse(self.progress.ask(site, self.fetch, which))
        asked = [path.removeprefix('/v1/addon/progress') for _, path, _ in site.asked]
        self.assertEqual(asked, ['', '?from=watching', '?from=pinned&titles=p1%2Cp2'])
        self.assertIsNone(self.progress.answer)

    def test_what_comes_late_is_dropped(self) -> None:
        def slow(*_: object) -> dict:
            self.progress.forget()  # they disconnect meanwhile
            return answer(title('a', 90))

        self.progress.ask(Site(progress=slow), self.fetch, 'auto', CUTOFF)
        self.assertIsNone(self.progress.answer)

        def fetch(url: str) -> bytes:
            self.progress.forget()
            return self.fetch(url)

        self.progress.ask(Site(progress=answer(title('a', 90))), fetch, 'auto', CUTOFF)
        self.assertEqual((self.progress.answer, self.sent.get('covers')), (None, None))

    def draw(self, given: dict, whole: bool = False, unfolded: bool = True, **chosen: object) -> str:
        chosen = {'progressOrder': 'words', 'progressRows': 3, **chosen}
        self.progress.ask(Site(progress=given), self.fetch, 'auto', CUTOFF)
        with unittest.mock.patch.object(underdecks, 'chosen', chosen.__getitem__), unittest.mock.patch('time.time', lambda: NOW):
            return underdecks.draw(self.progress, unfolded, whole)

    def test_the_rows_are_in_the_order_and_as_many_as_they_have_chosen(self) -> None:
        shows = answer(title('b', 70), title('C', 90), title('a', 80), title('d', 60))
        rows = lambda page: re.findall(r'data-act="open:(\d)"[^>]*>(\w)', page)
        self.assertEqual(rows(self.draw(shows)), [('1', 'C'), ('2', 'a'), ('0', 'b')])
        self.assertIn('See all 4', self.draw(shows))
        self.assertEqual(len(rows(self.draw(shows, whole=True))), 4)
        self.assertEqual([name for _, name in rows(self.draw(shows, progressOrder='title', progressRows=0))], ['a', 'b', 'C', 'd'])
        self.assertNotIn('data-act="all"', self.draw(shows, progressRows=5))

    def test_what_it_says(self) -> None:
        page = self.draw(answer(title('a', 90)))
        for each in ('1,200', 'words you know', '+100 in 7 days', '+1.5%', '90.0%', '60.0%', '40%', 'all but one in 25%'):
            self.assertIn(each, page)
        free = self.draw(answer(title('a', 90, sentences=None, nearly=None, wordsUp=-0.31), history=[[NOW - 60, 1190]]))
        self.assertNotIn('Sentences', free)
        self.assertIn('−0.3%', free)
        self.assertIn('+10 today', free)
        folded = self.draw(answer(title('a', 90)), unfolded=False)
        self.assertIn('1,200', folded)
        self.assertNotIn('open:0', folded)

    def test_with_no_title_it_says_what_to_do(self) -> None:
        self.assertIn('data-act="pick"', self.draw(answer()))
        self.assertIn('Pin the anime', self.draw(answer(**{'from': 'pinned'})))
        self.assertNotIn('data-act="pick"', self.draw(answer(pending=True)))

    def test_nothing_of_the_site_can_be_more_than_text(self) -> None:
        page = self.draw(answer(title('"><img src=x onerror=alert(1)>', 90)))
        self.assertNotIn('<img src=x', page)
        self.assertIn('&lt;img src=x', page)
