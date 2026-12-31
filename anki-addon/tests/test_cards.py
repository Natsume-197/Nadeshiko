from __future__ import annotations

import time
from datetime import datetime
from unittest import mock

from support import DAY, Case
from nadeshiko import cards

QUERY = {'decksQuery': 'deck:Mining', 'wordField': 'Expression', 'readingField': None}


class Looking(Case):
    def test_a_mark_changes_with_whatever_happens_to_a_note(self) -> None:
        notes = [self.add(f'語{n}') for n in range(6)]
        cards_of = [note.cards()[0].id for note in notes]
        self.study(notes[4])
        before = cards.look(self.col, 'deck:Mining')
        self.assertEqual([seen.cards for seen in before.values()], [[card] for card in cards_of])

        self.col.update_note(notes[0]), self.touch('notes', notes[0].id)
        self.study(notes[1]), self.touch('cards', cards_of[1])
        self.col.set_deck([cards_of[2]], self.col.decks.id('Other'))
        self.col.remove_notes([notes[3].id])
        self.col.sched.schedule_cards_as_new([cards_of[4]]), self.touch('cards', cards_of[4])
        after = cards.look(self.col, 'deck:Mining')
        same = [note.id for note in notes if after.get(note.id) == before[note.id]]
        self.assertEqual(same, [notes[5].id])
        self.assertEqual(before.keys() - after.keys(), {notes[2].id, notes[3].id})

    def test_a_note_has_the_cards_of_the_search_and_no_others(self) -> None:
        self.kind('Two', ('Word', 'Meaning'), ['{{Word}}', '{{Meaning}}'])
        note = self.add('猫', 'cat', kind='Two')
        first, second = note.cards()
        self.col.set_deck([second.id], self.col.decks.id('Mining::Reverse'))
        self.assertEqual(cards.look(self.col, 'deck:Mining')[note.id].cards, [first.id, second.id])
        self.assertEqual(cards.look(self.col, '"deck:Mining::Reverse"')[note.id].cards, [second.id])


class Words(Case):
    def words(self, query: dict = QUERY) -> list[dict]:
        notes = cards.look(self.col, query['decksQuery'])
        return cards.words(self.col, query, [card for note in notes.values() for card in note.cards])

    def test_say_how_well_each_word_is_known(self) -> None:
        cat = self.add('<b>猫</b>', 'ねこ')
        dog = self.add('犬')
        self.study(cat, 30, lapses=2)
        dog.tags = ['Leech']
        self.col.update_note(dog)
        self.assertEqual(self.words(), [
            {
                'noteId': cat.id, 'rawWord': '<b>猫</b>', 'rawReading': 'ねこ', 'intervalDays': 30, 'reps': 1, 'lapses': 2,
                'isLeech': False, 'cardCount': 1, 'suspendedCount': 0, 'suspended': False,
            },
            {
                'noteId': dog.id, 'rawWord': '犬', 'rawReading': '', 'intervalDays': 0, 'reps': 0, 'lapses': 0,
                'isLeech': True, 'cardCount': 1, 'suspendedCount': 0, 'suspended': False,
            },
        ])

    def test_a_note_with_several_cards_goes_by_the_one_that_says_it_best(self) -> None:
        self.kind('Three', ('Expression', 'Meaning'), ['{{Expression}}', '{{Meaning}}', 'x {{Expression}}'])
        note = self.add('猫', 'cat', kind='Three')
        self.study(note, 9, card=0)
        self.study(note, 200, card=1, queue=-1, lapses=7)
        self.study(note, 12, card=2)
        [word] = self.words()
        self.assertEqual((word['intervalDays'], word['lapses'], word['cardCount']), (12, 7, 3))
        self.assertEqual((word['suspended'], word['suspendedCount']), (False, 1))
        self.col.sched.suspend_notes([note.id])
        [word] = self.words()
        self.assertEqual((word['intervalDays'], word['suspended'], word['suspendedCount']), (200, True, 3))

    def test_a_sentence_is_no_word_while_another_field_has_one(self) -> None:
        # As in the Core 2k deck.
        fields = ('Vocabulary-Kanji', 'Vocabulary-Kana', 'Expression', 'Reading')
        self.kind('Core', fields, ['{{Vocabulary-Kanji}}'])
        self.add('猫', 'ねこ', '猫が好きです。', 'ねこがすきです。', kind='Core')
        # Those that have it with something else, and one with nothing but a sentence.
        self.kind('Several', ('Front', 'Expression', 'Kanji'), ['{{Expression}}'])
        self.add('', '行く、歩く', '行', kind='Several')
        self.add('', '犬<br>犬がいる。', '犬', kind='Several')
        self.add('', '<b>鳥</b>がいる。', '鳥', kind='Several')
        self.add('', '昨日は寒かった。', '', kind='Several')
        found = [(word['rawWord'], word['rawReading']) for word in self.words()]
        self.assertEqual(found, [
            ('猫', 'ねこ'), ('行く、歩く', ''), ('犬<br>犬がいる。', ''), ('<b>鳥</b>がいる。', ''), ('昨日は寒かった。', ''),
        ])

    def test_a_note_without_the_chosen_field_goes_by_its_other_names(self) -> None:
        self.kind('Old', ('Sentence', 'Word', 'Kana'), ['{{Word}}'])
        self.kind('Own', ('Frase', 'Palabra', 'Traducción'), ['{{Palabra}}'])
        self.add('猫がいる。', '猫', 'ねこ', kind='Old')
        self.add('犬がいる。', '<div>犬[いぬ]</div>', 'perro', kind='Own')
        self.add('昨日はとても寒かったので出かけなかった。', '今日はもう寒くないから行こう', 'x', kind='Own')
        found = [(word['rawWord'], word['rawReading']) for word in self.words()]
        self.assertEqual(found, [('猫', 'ねこ'), ('<div>犬[いぬ]</div>', ''), ('今日はもう寒くないから行こう', '')])

    def test_an_empty_field_is_not_the_one(self) -> None:
        self.kind('Both', ('Front', 'Word'), ['{{Front}}'])
        self.add('猫', ' ', kind='Both')
        self.assertEqual(self.words(QUERY | {'wordField': 'Word'})[0]['rawWord'], '猫')


class Studied(Case):
    def studied(self, search: str = 'deck:Mining') -> list[dict]:
        notes = cards.look(self.col, search)
        found = cards.studied(self.col, QUERY, [card for note in notes.values() for card in note.cards])
        return cards.with_history(self.col, found)

    def test_a_card_goes_as_it_is_with_its_answers_in_order(self) -> None:
        note = self.add(' 食[た]べる', 'たべる')
        self.add('猫')
        self.study(note, 3)
        card = self.study(note, 12)
        [found] = self.studied()
        log = found.pop('log')
        self.assertEqual(found, {
            'word': ' 食[た]べる', 'reading': 'たべる', 'wordId': None,
            'type': 2, 'queue': 2, 'due': card.due, 'interval': 12,
        })
        self.assertEqual([row[1:] for row in log], [[3, 3, 0, 2500, 4000, 0], [3, 12, 0, 2500, 4000, 0]])
        self.assertLess(log[0][0], log[1][0])

    def test_of_a_note_goes_the_studied_card_that_shows_the_word(self) -> None:
        self.kind('Both', ('Expression', 'Meaning'), ['{{Meaning}}', '{{kanji:Expression}}'])
        both, reverse = self.add('猫', 'cat', kind='Both'), self.add('犬', 'dog', kind='Both')
        self.study(both, 30, card=0)
        self.study(both, 4, card=1)
        self.study(reverse, 8, card=0)
        self.assertEqual([(card['word'], card['interval']) for card in self.studied()], [('猫', 4), ('犬', 8)])

    def test_a_card_lent_to_a_filtered_deck_keeps_its_date(self) -> None:
        note = self.add('猫')
        card = self.study(note, 9)
        card.odid, card.odue, card.did, card.due = card.did, card.due, 1, -100_000
        self.col.update_card(card)
        self.assertEqual(self.studied()[0]['due'], self.col.sched.today + 9)

    def test_notes_that_carry_their_number(self) -> None:
        ours, jiten = self.add('私', '<b>わたくし</b>'), self.add('猫', '', 'x <!-- jiten:1467640:0 -->')
        ours.guid = 'nadeshiko:1311110:わたし'
        self.col.update_note(ours)
        self.study(ours), self.study(jiten)
        found = [(card['wordId'], card['reading']) for card in self.studied()]
        self.assertEqual(found, [(1311110, 'わたし'), (1467640, '')])


class Around(Case):
    def test_day_zero_is_noon_of_the_first_day(self) -> None:
        today = datetime.fromtimestamp(cards.day_zero(self.col) / 1000 + self.col.sched.today * 86_400)
        cutoff = datetime.fromtimestamp(self.col.sched.day_cutoff)
        self.assertEqual(today.hour, 12)
        self.assertEqual((cutoff.date() - today.date()).days, 1)

    def test_the_deck_with_most_of_the_cards_says_how_they_are_studied(self) -> None:
        preset = self.col.decks.add_config('Mine')
        preset['desiredRetention'], preset['new']['perDay'] = 0.85, 12
        self.col.decks.update_config(preset)
        deck = self.col.decks.get(self.deck)
        deck['conf'] = preset['id']
        self.col.decks.save(deck)
        self.col.set_config('rollover', 5)
        mine = [self.add(f'語{n}').cards()[0].id for n in range(3)]
        other = self.add('猫', deck=self.col.decks.id('Other')).cards()[0].id
        found = cards.setup(self.col, [*mine, other])
        self.assertAlmostEqual(found['preset']['desiredRetention'], 0.85, places=5)
        self.assertEqual((found['preset']['new']['perDay'], found['dayStartHour']), (12, 5))
        self.assertIsNone(cards.setup(self.col, [other])['preset'])

    def test_the_fsrs_that_gives_their_dates(self) -> None:
        card = self.add('猫').cards()[0].id
        self.assertIs(cards.setup(self.col, [card])['fsrs'], False)
        self.col.set_config('fsrs', True)
        self.assertEqual(cards.setup(self.col, [card])['fsrs'], 6)
        # One that has a place for the parameters of the next one, full or not.
        preset = self.col.decks.config_dict_for_deck_id
        with mock.patch.object(self.col.decks, 'config_dict_for_deck_id', lambda deck: {**preset(deck), 'fsrsParams7': []}):
            self.assertEqual(cards.setup(self.col, [card])['fsrs'], 7)

    def test_the_names_to_choose_from(self) -> None:
        self.add('猫')
        names = cards.collection_names(self.col)
        self.assertIn('Mining', names['decks'])
        self.assertNotIn('Default', names['decks'])
        self.assertIn({'name': 'Mine', 'fields': list(self.FIELDS)}, names['noteTypes'])
        self.assertIn({'name': 'Basic', 'fields': ['Front', 'Back']}, names['noteTypes'])
        self.assertFalse(names['fsrs'])
        self.col.set_config('fsrs', True)
        self.assertTrue(cards.collection_names(self.col)['fsrs'])

    def test_the_deck_they_review_most(self) -> None:
        main = lambda: cards.collection_names(self.col)['main']
        deck = lambda name: self.col.decks.id(name)
        self.assertIsNone(main())
        # Without answers, that of the cards. Japanese has two halves, and Other only one card.
        for n, name in enumerate(['日本語::漢字', '日本語::語彙', 'Other', '日本語::漢字', '日本語::語彙']):
            self.add(f'語{n}', deck=deck(name))
        self.assertEqual(main(), '日本語')
        # Nearly all the answers of the month are of one of them, wherever a filtered deck has the card now.
        self.answered = round(time.time() - 20 * DAY) * 1000
        words = [self.study(self.add(f'言{n}', deck=deck('日本語::語彙::N5')), 1) for n in range(4)]
        self.study(self.add('字', deck=deck('日本語::漢字')), 1)
        self.assertEqual(main(), '日本語::語彙::N5')
        cram = self.col.decks.new_filtered('Cram')
        self.col.db.execute('update cards set did = ?, odid = did where id = ?', cram, words[0].id)
        self.assertEqual(main(), '日本語::語彙::N5')
        # What they did a year ago is not what they do now.
        self.col.db.execute('update revlog set id = id - ?', 365 * DAY * 1000)
        self.study(self.add('犬', deck=deck('Other')), 1)
        self.assertEqual(main(), 'Other')
