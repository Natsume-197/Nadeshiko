from __future__ import annotations

from support import Case
from nadeshiko.change import put_back, scene_fields, swap
from nadeshiko.texts import Told

PROFILE = [
    {'key': 'Expression', 'value': '{word}'},
    {'key': 'Sentence', 'value': '<div>{content_jp_highlight}</div>'},
    {'key': 'Picture', 'value': '{image}{sentence-audio}'},
    {'key': 'ExpressionReading', 'value': '{sentence-furigana} {definition}'},
    {'key': 'NotHere', 'value': '{sentence-jp}'},
]
VALUES = {'content_jp_highlight': '<b>猫</b>だ。', 'image': '<img src="new.webp">', 'sentence-furigana': '猫[ねこ]だ。'}


class Change(Case):
    def setUp(self) -> None:
        super().setUp()
        self.note = self.add('猫', 'ねこ', '古い文', '<img src="old.webp">')
        self.before = self.note.values()

    def values(self) -> list[str]:
        return self.col.get_note(self.note.id).values()

    def swap(self, files: dict | None = None):
        return swap(self.col, self.note.id, PROFILE, VALUES, files or {}, 'Another scene')

    def test_only_the_fields_of_a_scene_change_and_one_undo_takes_it_back(self) -> None:
        self.assertEqual([name for name, _ in scene_fields(PROFILE, self.note)], ['Sentence', 'Picture'])
        self.swap({'new.webp': b'new'})
        self.assertEqual(self.values(), ['猫', 'ねこ', '<div><b>猫</b>だ。</div>', '<img src="new.webp">'])
        self.assertEqual(self.col.undo_status().undo, 'Another scene')
        self.col.undo()
        self.assertEqual(self.values(), self.before)

    def test_the_earlier_scene_comes_back_and_goes_again(self) -> None:
        changed = self.swap()
        after = self.values()
        again = put_back(self.col, changed.entry, 'Back')
        self.assertEqual(self.values(), self.before)
        put_back(self.col, again.entry, 'Back')
        self.assertEqual(self.values(), after)

    def test_what_the_reader_wrote_afterwards_stays(self) -> None:
        entry = self.swap().entry
        note = self.col.get_note(self.note.id)
        note['Sentence'] = 'mine'
        self.col.update_note(note)
        self.assertReason('edited', lambda: put_back(self.col, entry, 'Back'))
        self.assertEqual(self.values()[2], 'mine')

    def test_a_note_that_is_gone_and_one_without_room(self) -> None:
        self.assertReason('fields', lambda: swap(self.col, self.note.id, PROFILE[:1], VALUES, {}, 'x'))
        entry = self.swap().entry
        self.col.remove_notes([self.note.id])
        self.assertReason('gone', self.swap)
        self.assertReason('gone', lambda: put_back(self.col, entry, 'Back'))

    def assertReason(self, reason: str, does) -> None:
        with self.assertRaises(Told) as told:
            does()
        self.assertEqual(told.exception.reason, reason)
