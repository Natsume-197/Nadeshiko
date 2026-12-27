from __future__ import annotations

from support import Case
from nadeshiko.drawing import draw


class Draw(Case):
    def look(self, front: str, back: str, *values: str, css: str = '', cloze: bool = False) -> dict:
        kinds = self.col.models
        self.count = getattr(self, 'count', 0) + 1
        self.kind(f'Look {self.count}', self.FIELDS, [front], cloze)
        kind = kinds.by_name(f'Look {self.count}')
        kind['tmpls'][0]['afmt'], kind['css'] = back, css
        kinds.update_dict(kind)
        self.card = self.add(*values, kind=kind['name']).cards()[0]
        drawn, self.css = draw(self.col, self.card.id)
        return drawn

    def test_the_two_sides_as_the_reviewer_has_them(self) -> None:
        said = self.look('<b>{{Expression}}</b>', '{{FrontSide}}<hr id=answer>{{Sentence}}', '猫', '', '<img src="my cat.webp">', css='.card { color: red }')
        self.assertEqual((said['id'], said['note'], said['bodyClass']), (self.card.id, self.card.nid, 'card card1'))
        self.assertEqual(said['front'], '<b>猫</b>')
        self.assertEqual(said['back'], '<b>猫</b><hr id=answer><img src="my%20cat.webp">')
        self.assertIn('color: red', self.css)

    def test_the_sounds_of_each_side_and_the_voices_of_the_computer(self) -> None:
        said = self.look('{{Expression}}{{tts ja_JP:Expression}}', '{{Sentence}}', '猫[sound:cat 1.mp3]', '', '[sound:b.mp3][sound:c.mp3]')
        self.assertEqual(said['sounds'], {'front': ['cat 1.mp3', None], 'back': ['b.mp3', 'c.mp3']})
        self.assertIn('[anki:play:q:0]', said['front'])

    def test_the_mark_changes_with_what_is_seen(self) -> None:
        said = self.look('{{Expression}}', '{{Sentence}}', '猫')
        note = self.card.note()
        note['Picture'] = 'not in the card'
        self.col.update_note(note)
        self.assertEqual(draw(self.col, self.card.id)[0]['hash'], said['hash'])
        note['Sentence'] = '猫がいる。'
        self.col.update_note(note)
        self.assertNotEqual(draw(self.col, self.card.id)[0]['hash'], said['hash'])

    def test_a_typed_answer(self) -> None:
        said = self.look('{{Expression}}{{type:Sentence}}', '{{Expression}}<hr id=answer>{{type:Sentence}}', 'cat', '', '<b>猫</b>')
        self.assertIn('[[type:Sentence]]', said['front'])  # where the box goes
        self.assertIn('猫', said['back'])
        self.assertNotIn('[[type', said['back'])
        self.assertEqual(said['back'].count('<hr id=answer>'), 1)
        empty = self.look('{{Expression}}{{type:Sentence}}', '{{Expression}}{{type:Sentence}}', 'cat')
        self.assertEqual((empty['front'], empty['back']), ('cat', 'cat'))

    def test_a_typed_cloze(self) -> None:
        said = self.look('{{cloze:Expression}}{{type:cloze:Expression}}', '{{cloze:Expression}}{{type:cloze:Expression}}', '{{c1::猫}}がいる', cloze=True)
        self.assertIn('猫', said['back'].split('</span>', 1)[1])
        self.assertNotIn('[[type', said['back'])
