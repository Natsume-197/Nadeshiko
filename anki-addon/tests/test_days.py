from __future__ import annotations

import json
import time

from support import DAY, DeckCase
from nadeshiko.days import DAYS, Copy, snapshot


class Snapshot(DeckCase):
    def setUp(self) -> None:
        super().setUp()
        self.kind('Two', self.FIELDS, ['{{Expression}}', '{{Sentence}}'])
        self.below = self.col.decks.id('Mining::Below')

    def look(self) -> dict:
        self.copy = Copy(self.folder / 'copy')
        self.copy.make(self.col)
        said, self.all = snapshot(self.copy, self.deck)
        self.lists, self.rows = [day['cards'] for day in said['days']], {row[0]: row for row in said['cards']}
        return said

    def study(self, note, days=5, card=0, **changes):
        """With what this Anki would have kept in the card."""
        card = super().study(note, days, card, **changes)
        self.col.db.execute('update revlog set id = ? where id = ?', now := (int(time.time()) - days * DAY) * 1000 + self.col.card_count(), self.answered)
        self.col.db.execute('update cards set data = ? where id = ?', json.dumps({'s': float(days), 'd': 5.0, 'dr': 0.9, 'lrt': now // 1000}), card.id)
        return self.col.get_card(card.id)

    def test_the_days_are_those_that_anki_will_have(self) -> None:
        soon = [self.study(self.add(f'due in {n}', deck=self.below if n % 2 else None), 5, due=self.col.sched.today + n) for n in range(4)]
        late = self.study(self.add('late'), 5, due=self.col.sched.today + 40)
        self.add('both', 'x', 'sides', kind='Two')
        step = self.add('in its steps').cards()[0]
        self.press(step, 1)
        self.col.decks.set_current(self.deck)
        today = [each.card.id for each in self.col.sched.get_queued_cards(fetch_limit=99).cards]
        self.col.decks.set_current(1)
        before, undo = self.everything(), self.col.undo_status().undo

        said = self.look()
        self.assertEqual(self.lists[0], [*today, *({step.id} - {*today})])
        for n, card in enumerate(soon):
            self.assertIn(card.id, self.lists[n])
        self.assertEqual((len(self.lists), late.id in self.rows), (DAYS, False))
        self.assertEqual({*self.all}, {*self.col.find_cards('deck:Mining')})
        self.assertEqual({*self.rows}, {card for cards in self.lists for card in cards})
        self.assertEqual([each['id'] for each in said['decks']], sorted([self.deck, self.below]))
        ends = [day['ends'] for day in said['days']]
        self.assertEqual((ends[0] // 1000, ends), (self.col.sched.day_cutoff, sorted(ends)))
        # Of the reader's nothing has moved: not what they can undo, nor the deck that they had chosen.
        self.assertEqual((self.everything(), self.col.undo_status().undo, self.col.decks.get_current_id()), (before, undo, 1))

    def test_each_card_goes_as_it_is(self) -> None:
        note = self.add('猫')
        card = self.study(note, 9, due=self.col.sched.today, lapses=2)
        new = self.add('犬').cards()[0]
        said = self.look()
        *row, answered, stability, difficulty = self.rows[card.id]
        self.assertEqual((row, stability, difficulty), ([card.id, self.deck, 2, 2, self.col.sched.today, 9, 0, 1, 2], 9.0, 5.0))
        self.assertAlmostEqual(answered, time.time() - 9 * DAY, delta=60)
        self.assertEqual(self.rows[new.id][:4] + self.rows[new.id][9:], [new.id, self.deck, 0, 0, None, None, None])
        self.assertEqual((said['name'], said['ankiId'], said['today'], said['ratings']), ('Mining', self.deck, self.col.sched.today, [0, 0, 1, 0]))
        self.assertEqual(said['dayStartHour'], self.col.get_config('rollover'))

    def test_what_an_older_anki_did_not_keep_in_the_card(self) -> None:
        card = self.study(self.add('猫'), 9, due=self.col.sched.today)
        self.col.db.execute("update cards set data = '{}' where id = ?", card.id)
        self.look()
        found = self.col.compute_memory_state(card.id)
        *_, answered, stability, difficulty = self.rows[card.id]
        self.assertAlmostEqual(answered, time.time() - 9 * DAY, delta=60)
        self.assertEqual((stability, difficulty), (found.stability, found.difficulty))

    def test_the_options_of_each_deck(self) -> None:
        self.preset('new', delays=[2.0, 15.0], perDay=3)
        self.preset('rev', maxIvl=300, perDay=7)
        own = self.col.decks.get(self.deck)
        own['newLimit'] = 4
        self.col.decks.save(own)
        self.study(self.add('猫', deck=self.below), 5, due=self.col.sched.today)
        [deck] = [each for each in self.look()['decks'] if each['id'] == self.deck]
        new, rev = deck['preset']['new'], deck['preset']['rev']
        self.assertEqual((new['delays'], new['perDay'], rev['maxIvl'], rev['perDay']), ([2.0, 15.0], 3, 300, 7))
        self.assertEqual((deck['newLimit'], deck['reviewLimit']), (4, None))
        self.assertNotIn('timer', deck['preset'])  # what the site does not look at stays here

    def test_the_easy_days_and_whether_anki_sees_to_them(self) -> None:
        self.study(self.add('猫'), 5, due=self.col.sched.today)
        said = self.look()
        self.assertEqual((said['decks'][0]['preset']['easyDaysPercentages'], said['loadBalancerEnabled']), ([1.0] * 7, True))
        preset = self.col.decks.config_dict_for_deck_id(self.deck)
        preset['easyDaysPercentages'] = [1, 1, 1, 1, 1, 0, 0.5]
        self.col.decks.update_config(preset)
        self.col.set_config('loadBalancerEnabled', False)
        said = self.look()
        self.assertEqual((said['decks'][0]['preset']['easyDaysPercentages'][4:], said['loadBalancerEnabled']), ([1.0, 0.0, 0.5], False))

    def test_a_card_lent_to_a_filtered_deck_says_where_it_lives(self) -> None:
        card = self.add('猫').cards()[0]
        self.press(card, 1)
        due = self.col.get_card(card.id).due
        cram = self.col.sched.get_or_create_filtered_deck(0)
        cram.name, cram.config.search_terms[0].search = 'Cram', 'deck:Mining'
        self.col.sched.add_or_update_filtered_deck(cram)
        self.assertEqual(self.col.get_card(card.id).odid, self.deck)
        self.look()
        self.assertEqual(self.rows[card.id][1:5], [self.deck, 1, 1, due])

    def test_a_card_lent_to_a_filtered_deck_that_is_gone(self) -> None:
        """Another device deleted the deck while the card was answered here. Anki does not show it any more, nor can answer it."""
        lost, other = (self.add(text).cards()[0] for text in ('猫', '犬'))
        self.press(lost, 1)
        self.col.db.execute('update cards set did = 5, odid = did, odue = due where id = ?', lost.id)
        self.look()
        self.assertEqual((self.lists[0], {*self.all}), ([other.id], {lost.id, other.id}))

    def test_the_copy_does_not_stay(self) -> None:
        self.add('猫')
        self.look()
        self.copy.delete()
        self.assertFalse((self.folder / 'copy').exists())
