"""
The process that `test_drawn.py` starts: notes and templates of all kinds, odd and broken ones too, drawn by a real Anki. The
site has to draw them the same when their deck comes in a file (`ankiTemplate.ts`), and has nobody to ask.

    drawn.py <file>            a line of JSON for each card
"""

from __future__ import annotations

import json
import re
import sys
import tempfile
from pathlib import Path
from typing import Any

import support  # noqa: F401
from anki.collection import Collection
from nadeshiko.drawing import draw

AB = ['A', 'B']
TEXT = ['Text', 'Extra']
GAPS = '{{c1::uno::pista}} y {{c2::dos <b>x</b>}} {{c1::tres {{c2::cuatro}} fin}} "q"'
SHAPES = (
    '{{c1::image-occlusion:rect:left=.1:top=.2:width=.3:height=.4}}{{c2::image-occlusion:polygon:points=1,2 3,4:oi=0}}'
    '{{c0::image-occlusion:text:left=.1:top=.2:text=ho\\:la:scale=1:fs=.05}}'
    '{{c1::image-occlusion:ellipse:left=.1:top=.2:rx=.3:ry=.4:angle=12:fill=#fff}}'
)
ALL = ''.join(chr(each) for each in range(32, 127) if chr(each) not in '<>"')
"""Every sign that a name can have in a page."""

CASES: tuple[tuple[list[str], list[str], str, str], ...] = (
    (AB, ['漢字[かんじ]を 読[よ]む', 'x<br>'], '{{A}}', '{{FrontSide}}<hr id=answer>{{B}}'),
    (AB, ['漢字[かんじ]を 読[よ]む', 'x<br>'], '{{furigana:A}} {{kanji:A}} {{kana:A}} {{text:B}} {{hint:B}}', '{{Tags}} {{Type}} {{Deck}} {{Subdeck}} {{Card}} {{CardFlag}} {{CardID}}'),
    (AB, ['私は 学生[がくせい]です<b> 本[ほん]</b>&nbsp;机[つくえ] [sound:a.mp3] x[sound:b.mp3]', 'y'], '{{furigana:A}}|{{kanji:A}}|{{kana:A}}', 'z'),
    (AB, ['a [b[c]] d[e]f[g] h&nbsp;i[j] >k[l]', '漢字[かん\nじ] x[ y ]'], '{{furigana:A}}', '{{furigana:B}}|{{kana:B}}'),
    # What is there and what is not.
    (AB, ['<br> <div></div>&nbsp;', 'y'], '{{#A}}hay{{/A}}{{^A}}no{{/A}}{{B}}', '{{hint:A}}'),
    (AB, ['<br> <div></div>', 'y'], '{{#A}}hay{{/A}}{{^A}}no{{/A}}{{B}}', '{{hint:A}}'),
    (AB, ['x', '<BR/>< br><div ><p></p>'], '{{A}}{{#B}}b{{/B}}', 'z'),
    (AB, ['x', '<br / >'], '{{A}}{{#B}}b{{/B}}', 'z'),
    (AB, ['x', '<BR /><DIV></DIV>\t'], '{{A}}{{#B}}b{{/B}}', 'z'),
    (AB, ['x', '\n'], '{{A}}{{#B}}b{{/B}}{{hint:B}}', 'z'),
    (AB, ['x', 'y'], '{{# A }}si{{/ A }}{{ #B }}no{{ /B}}{{c1}}{{#c1}}uno{{/c1}}{{#c2}}dos{{/c2}}{{^c2}}no dos{{/c2}}', '{{FrontSide}}{{text:FrontSide}}'),
    (AB, ['x', 'y'], '{{A}}{{#A}}{{#B}}1{{/B}}{{^B}}2{{/B}}{{/A}}', 'z'),
    (AB, ['x', 'y'], 'A\r\n{{A}}\r\n{{#B}}\r\nq\r\n{{/B}}', 'z'),
    (AB, ['x', 'y'], '{{FrontSide}}{{A}}', 'z'),
    (['Tags', 'Card'], ['mis tags', ''], '{{Tags}}|{{Card}}|{{Type}}', 'z'),
    # A front with nothing of its note.
    (AB, ['', 'y'], '{{^A}}{{B}}{{/A}}', 'z'),
    (AB, ['', 'y'], '{{^A}}texto{{/A}}', 'z'),
    (AB, ['x', 'y'], '{{^A}}texto{{/A}}', 'z'),
    (AB, ['', 'y'], 'solo {{Deck}}', 'z'),
    (AB, ['', 'y'], 'solo texto', 'z'),
    (AB, ['', ''], '{{hint:A}}{{A}}', 'z'),
    # Filters.
    (AB, ['a & b &amp; c', 'y'], '{{text:A}}|{{text:B}}', 'z'),
    (AB, ['a &amp; b&nbsp;c &eacute; &hellip; &#x3042; &#12354; &alpha; &Omega; &sigma; &yuml;', 'a &foo; b &amp; c'], '{{text:A}}|{{text:B}}', 'z'),
    (AB, ['x<style>p{}</style>y<script>1<2</script>z<!-- q -->w<b>v</b> < 3 > 2', 'y'], '{{text:A}}', 'z'),
    (AB, ['a\u00a0b &nbsp; c', 'y'], '{{text:A}}|{{furigana:A}}', 'z'),
    (AB, ['x', 'y'], '{{A}}{{hint:B}}{{hint:B}}', '{{hint:A}}'),
    (AB, ['a', 'y'], '{{B}}{{otro:A}}{{uno:dos:text:A}}', '{{x:}}'),
    (AB, ['x', 'y'], '{{A}}{{furigana:}}{{kana:kanji:furigana:B}}', 'z'),
    # Sounds, and what is read aloud.
    (AB, ['[sound:a b.mp3] texto [sound:c&amp;d.mp3]', 'y'], '{{A}}{{tts ja_JP voices=X speed=0.8:B}}', '{{FrontSide}}{{A}}'),
    (AB, ['x', 'y'], '{{A}}[anki:tts lang=ja_JP]{{B}} hola[/anki:tts][anki:otro x=1]q[/anki:otro][sound:]', '[sound:&#39;z&#39;.mp3]'),
    (AB, ['x [sound:q.mp3] <b>n</b>&amp;', 'y'], '{{B}}{{tts en_US:A}}', '{{A}}'),
    # An answer that is typed.
    (AB, ['resp & <b>x</b>', 'y'], '{{B}}{{type:A}}', '{{FrontSide}}<hr id=answer>{{type:A}}'),
    (AB, ['resp', 'y'], '{{B}}{{type:nc:A}}', '{{type:nc:A}}'),
    (AB, ['', 'y'], '{{B}}{{type:A}}', '{{FrontSide}}<hr id=answer>{{type:A}}'),
    (AB, ['a<br>b<div>c</div>d &lt;x&gt; [sound:q.mp3] "e" \'f\'', 'y'], '{{B}}{{type:A}}', '{{type:A}}'),
    (AB, ['x', 'y'], '{{A}}', '{{B}}{{type:A}}'),
    # Files.
    (AB, [f'<img src="{ALL}">', '<img src="_u.png">'], '{{A}}{{B}}<img src="_v w.png"><script src="_a b.js"></script>', 'z'),
    (AB, ['<img src="a b%20#1?.png"> <img src=x.png><audio src=\'ñ é.mp3\'></audio><img src="https://x.y/a b.png">', 'y'], '{{A}}', 'z'),
    (AB, ['<img alt="a>b" src="p q.png"><object data="d e.pdf"><video src=\'v w.mp4\'></video><source src="s t.mp3"><iframe src="i j.html"></iframe>', 'y'], '{{A}}', 'z'),
    # Marks that are not, and the old ones.
    (AB, ['x', 'y'], '{{B}}<!-- {{Nada}} {{A}} -->', '<!-- {{FrontSide}} -->{{FrontSide}}'),
    (AB, ['x', 'y'], '{{A}} <!-- sin cerrar {{B}}', 'z'),
    (AB, ['x', 'y'], '{{A}} <! {{B}} { {{B}} }} <- <!-', 'z'),
    (AB, ['x', 'y'], '{{A}} {{B', 'z'),
    (AB, ['x', '{{A}} {{c1::q}}'], '{{A}}{{B}}{{cloze:B}}', 'z{{cloze:A}}'),
    (AB, ['x', 'y'], '{{=<% %>=}}<%B%> {{A}}', '{{=<% %>=}}<%#A%>si<%/A%>'),
    (AB, ['x', 'y'], '\n {{=<% %>=}}\n<%A%><!-- <%Nada%> --><%', 'z'),
    # What cannot be followed.
    (AB, ['a', 'y'], '{{B}}{{Nada}}', 'z'),
    (AB, ['a', 'y'], '{{B}}', '{{x:Nada}}'),
    (AB, ['a', 'y'], '{{B}}{{#Nada}}q{{/Nada}}', 'z'),
    (AB, ['a', 'y'], '{{B}}{{#A}}q', 'z'),
    (AB, ['a', 'y'], '{{B}}{{#A}}q{{/B}}', 'z'),
    (AB, ['a', 'y'], '{{B}} {{ A }} {{text: A }} {{{B}}}', 'z'),
    (AB, ['a', 'y'], '{{A}}{{^A}}{{Nada}}{{/A}}', 'z'),
    # Gaps.
    (TEXT, [GAPS, 'e'], '{{cloze:Text}}|{{#c1}}UNO{{/c1}}{{^c1}}no uno{{/c1}}', '{{cloze:Text}}<br>{{Extra}}|{{cloze-only:Text}}'),
    (TEXT, [GAPS, 'e'], '{{cloze:Text}}{{type:cloze:Text}}', '{{cloze:Text}}<hr id=answer>{{type:cloze:Text}}'),
    (TEXT, ['{{c1::uno::pista}} y {{c2::dos}} {{c1::é\n"q"\'s\'::a::b}} {{c3::sin cerrar', 'e'], '{{cloze:Text}}|{{cloze-only:Text}}', '{{cloze:Text}}'),
    (TEXT, ['{{c1::a}} }} {{c1::a}} {{cx::b}}', 'e'], '{{cloze:Text}}{{type:cloze:Text}}', '{{cloze:Text}}{{type:cloze:Text}}'),
    (TEXT, ['{{c1::a::b::c}} {{c1::d {{c1::e}} f}}', 'e'], '{{cloze:Text}}|{{cloze-only:Text}}', '{{cloze:Text}}|{{cloze-only:Text}}'),
    (TEXT, ['{{c1::漢字[かんじ]}} が {{c2::x}}', 'e'], '{{cloze:furigana:Text}}#{{furigana:cloze:Text}}#{{text:cloze:Text}}', '{{cloze:Text}}#{{kana:cloze:Text}}'),
    (TEXT, ['{{c1::}}{{c1::::h}}', 'e'], '{{cloze:Text}}', '{{cloze:Text}}{{Extra}}{{cloze:Extra}}'),
    (TEXT, ['{{c1::<div>a::b</div>}} \\[ {{c2::x<i>y</i>}} \\] &#123;{c1::z}}', 'e'], '{{cloze:Text}}', '{{cloze:Text}}'),
    (TEXT, ['\\({{c1::x<b>y</b>}}\\) {{c1::[sound:a.mp3]}}', 'e'], '{{cloze:Text}}', '{{cloze:Text}}{{furigana:cloze:Text}}'),
    (TEXT, ['{{c0::a}} {{c1::b}} {{c12::c}} {{c01::d}}', 'e'], '{{cloze:Text}}{{#c12}}12{{/c12}}', '{{cloze:Text}}'),
    (TEXT, ['{{c1,2::multi}} {{c2::image-occlusion:rect:left=.1:top=.2:width=.3:height=.4:oi=1}}', 'e'], '{{cloze:Text}}', '{{cloze:Text}}'),
    (['Occlusion', 'Image'], [SHAPES, '<img src="a.png">'], '{{cloze:Occlusion}}{{Image}}', '{{cloze:Occlusion}}{{Image}}'),
)

MORE = re.compile(r"<br><a href='https://docs\.ankiweb\.net[^']*'>[^<]*</a>")
"""A way to the manual, which the site has no use for."""


def main(file: str) -> None:
    with tempfile.TemporaryDirectory() as folder, open(file, 'w', encoding='utf-8') as out:
        col = Collection(str(Path(folder) / 'collection.anki2'))
        for number, (fields, values, front, back) in enumerate(CASES):
            for each in _cards(col, f'Tipo {number}', fields, values, front, back):
                out.write(json.dumps(each, ensure_ascii=False) + '\n')
        col.close()


def _cards(col: Collection, name: str, fields: list[str], values: list[str], front: str, back: str) -> list[dict[str, Any]]:
    kind = col.models.new(name)
    cloze = '{{cloze:' in front and '{{cloze:' in back and len(fields[0]) > 1
    kind['type'] = int(cloze)
    for field in fields:
        col.models.add_field(kind, col.models.new_field(field))
    template = col.models.new_template('Tarjeta 1')
    # With this the note has its cards, and what Anki would not let anybody write comes after.
    template |= {'qfmt': '{{cloze:%s}}' % fields[0], 'afmt': '{{cloze:%s}}' % fields[0]} if cloze else {'qfmt': 'x{{%s}}{{Deck}}' % fields[0], 'afmt': 'x'}
    col.models.add_template(kind, template)
    col.models.add(kind)
    kind = col.models.by_name(name)
    note = col.new_note(kind)
    note.fields = values
    note.tags = ['uno', 'dos']
    col.add_note(note, col.decks.id('Padre::Hijo'))
    kind['tmpls'][0] |= {'qfmt': front, 'afmt': back}
    col.models.update_dict(kind, skip_checks=True)
    cards = []
    for card in note.cards():
        # Anki takes the number of a card from the clock, and a template can show it.
        number = 1_798_000_000_000 + int(name.split()[-1]) * 100 + card.ord
        col.db.execute('update cards set id = ? where id = ?', number, card.id)
        card = col.get_card(number)
        drawn, _ = draw(col, card.id)
        cards.append({
            'type': {'name': name, 'isCloze': cloze, 'css': '', 'fields': [{'name': field} for field in fields], 'cards': [{'name': 'Tarjeta 1', 'front': front, 'back': back}]},
            'card': {'values': values, 'tags': 'dos uno', 'id': card.id, 'ord': card.ord, 'deck': 'Padre::Hijo'},
            'drawn': {key: MORE.sub('', drawn[key]) if key in ('front', 'back') else drawn[key] for key in ('front', 'back', 'bodyClass', 'sounds')},
        })
    return cards


if __name__ == '__main__':
    main(sys.argv[1])
