from __future__ import annotations

import re
import unittest
from string import Formatter

import support
from anki.lang import lang_to_disk_lang, set_lang
from nadeshiko.client import SiteError
from nadeshiko.preview import furigana
from nadeshiko.texts import TEXTS, Told, language, problem, say


class Texts(unittest.TestCase):
    def tearDown(self) -> None:
        set_lang('en_US')

    def test_all_the_languages_say_the_same_things(self) -> None:
        holes = lambda text: sorted({name for _, name, *_ in Formatter().parse(text) if name})
        for code, texts in TEXTS.items():
            self.assertEqual(texts.keys(), TEXTS['en'].keys(), code)
            for name, text in texts.items():
                self.assertTrue(text.strip(), (code, name))
                for form in text.split(' | '):
                    self.assertEqual(holes(form), holes(TEXTS['en'][name].split(' | ')[0]), (code, name))

    def test_the_language_is_that_of_anki(self) -> None:
        for theirs, ours in {'es_ES': 'es', 'ja_JP': 'ja', 'pt_PT': 'pt-BR', 'zh_TW': 'zh-Hant', 'de_DE': 'en'}.items():
            set_lang(lang_to_disk_lang(theirs))
            self.assertEqual(language(), ours)

    def test_one_and_more(self) -> None:
        set_lang('en_US')
        self.assertEqual([say('new_notes', n=n) for n in (0, 1, 2)], ['0 new notes', '1 new note', '2 new notes'])

    def test_every_failure_has_something_to_say(self) -> None:
        set_lang('en_US')
        said = [problem(error) for error in (SiteError(0, ''), SiteError(429, ''), SiteError(500, ''), KeyError('x'), Told('gone'))]
        self.assertEqual(len(set(said)), 5)
        self.assertIn('10', problem(Told('limit', limit=10, when='18:00')))

    def test_furigana_lets_nothing_else_through(self) -> None:
        self.assertEqual(furigana('<b> 猫[ねこ]</b>がいる。'), '<b><ruby>猫<rt>ねこ</rt></ruby></b>がいる。')
        for bad in ('<img src=x onerror=alert(1)>', '<b onclick=x>猫</b>', ' <script>[x]', ' 猫[<svg/onload=x>]'):
            self.assertIsNone(re.search(r'<(?!/?(b|ruby|rt)>)', furigana(bad)), bad)
