import type { AnkiNoteType } from '@brigadasos/nadeshiko-shared/ankiTemplate';
import { MAX_NOTE_FILES } from '@brigadasos/nadeshiko-shared/studyImport';
import { describe, expect, test, vi } from 'vitest';
import type { AnkiMedia } from '../ankiFile';
import { noteLooks, titleOf } from './looks';

const media = (files: Record<string, string>): AnkiMedia =>
  new Map(
    Object.entries(files).map(([name, text]) => [
      name,
      { size: text.length, read: vi.fn(async () => new TextEncoder().encode(text)) },
    ]),
  );
const names = (...all: string[]) => media(Object.fromEntries(all.map((name) => [name, 'x'])));
const kind = (front: string, more: Partial<AnkiNoteType> = {}) => ({
  id: 'k',
  type: { name: 'Mine', isCloze: false, css: '', fields: [], cards: [{ name: 'Card 1', front, back: '' }], ...more },
});
const filesOf = async (values: string[], here: AnkiMedia, type = kind('')) => {
  const { noteOf } = await noteLooks([type], here);
  return (await noteOf('k', values, ''))?.files?.map(([name]) => name);
};

describe('the files that a note names', () => {
  test.each([
    ['<img src="cat 1.jpg">', 'cat 1.jpg'],
    ["<img src='cat%201.jpg'>", 'cat 1.jpg'],
    ['<img alt=x src=cat.png>', 'cat.png'],
    ['<img src="100%.png">', '100%.png'],
    // One is written with an escape in its own name.
    ['<img src="cat%201.png">', 'cat%201.png'],
    ['<video poster="still.jpg">', 'still.jpg'],
    ['<object data="drawing.svg"></object>', 'drawing.svg'],
    ['<a href="paper.pdf?page=2">', 'paper.pdf'],
    ['<div style="background: url(&quot;sky.png&quot;)">', 'sky.png'],
    ['[sound:a &amp; b.mp3]', 'a & b.mp3'],
    ['[sound:か\u3099.mp3]', 'が.mp3'],
  ])('%s', async (value, name) => {
    expect(await filesOf([value], names(name, 'other.png'))).toEqual([name]);
  });

  test('are only the ones that are here', async () => {
    const elsewhere =
      '<img src="https://a.example/cat.png"><img src="//a.example/cat.png"><img src="data:image/png,x">';
    expect(await filesOf([elsewhere, '[sound:gone.mp3]', '<img src="">'], names('cat.png'))).toEqual([]);
  });

  test('are each one once, and never too many', async () => {
    expect(await filesOf(['[sound:a.mp3]', '[sound:a.mp3]<img src=b.png>'], names('a.mp3', 'b.png'))).toEqual([
      'a.mp3',
      'b.png',
    ]);
    const many = Array.from({ length: MAX_NOTE_FILES + 5 }, (_, index) => `${index}.png`);
    const value = many.map((name) => `<img src="${name}">`).join('');
    expect(await filesOf([value], names(...many))).toHaveLength(MAX_NOTE_FILES);
  });

  test('are also the ones that its templates ask for by what a field says', async () => {
    const fields = [{ name: 'Word' }, { name: 'Id' }];
    const type = kind('<img src="{{Id}}.png">', {
      fields,
      cards: [null, { name: 'B', front: '{{#Id}}<audio src="voice_{{Id}}.mp3">{{/Id}}', back: '{{Word}}' }],
    });
    const here = names('12.png', 'voice_12.mp3', 'voice_.mp3');
    expect(await filesOf(['猫', '12'], here, type)).toEqual(['voice_12.mp3']);
    expect(await filesOf(['猫', '12'], here, kind('<img src="{{Id}}.png">', { fields }))).toEqual(['12.png']);
  });
});

describe('the files of its templates', () => {
  test('come with the ones that those bring by themselves, each read once', async () => {
    const here = media({
      '_base.css': '@import "_deep.css"; .a { background: url(sky.png) }',
      '_deep.css': '@font-face { src: url("_letters.woff2") } @import url(_base.css);',
      '_letters.woff2': 'x',
      '_run.js': 'load("_data.json"); load("free.mp3")',
      '_data.json': '["_last.png"]',
      '_last.png': 'x',
      'sky.png': 'x',
      'free.mp3': 'x',
      '_unused.png': 'x',
    });
    const type = kind('<script src="_run.js"></script><link rel="stylesheet" href="_base.css">');
    const { types } = await noteLooks([type, { ...type, id: 'other' }], here);
    const all = ['_run.js', '_base.css', '_data.json', '_deep.css', 'sky.png', '_last.png', '_letters.woff2'];
    for (const { files } of types) expect(files?.map(([name]) => name).sort()).toEqual([...all].sort());
    for (const file of here.values()) expect(vi.mocked(file.read).mock.calls.length).toBeLessThanOrEqual(1);
  });

  test('are not a word of its text that has a dot and a line', async () => {
    const here = names('_a.png', 'my_a.png');
    const { types } = await noteLooks([kind('see my_a.png and x_a.png')], here);
    expect(types[0]?.files).toEqual([]);
  });
});

test('a kind of note that does not fit has no place, and its cards look as ours', async () => {
  // What cannot be made smaller.
  const noise = Array.from({ length: 1_800_000 }, () => String.fromCharCode(33 + Math.floor(Math.random() * 90))).join(
    '',
  );
  const { types, placeOf } = await noteLooks(
    [
      { ...kind('a'), id: 'first' },
      { ...kind('b', { css: noise }), id: 'huge' },
      { ...kind('c'), id: 'last' },
    ],
    names(),
  );
  expect(types).toHaveLength(2);
  expect(['first', 'huge', 'last', 'never'].map(placeOf)).toEqual([0, undefined, 1, undefined]);
});

test('a note is called by what it says first', () => {
  expect(titleOf(['', '12', '<div>食べる<br>to eat</div>', 'dog'])).toBe('食べる to eat');
  expect(titleOf(['', '12', '<img src="a.png">'])).toBe('12');
  expect(titleOf(['<b></b>', ' '])).toBeUndefined();
  expect(titleOf(['The {{c1::dog::animal}} barks'])).toBe('The dog barks');
  expect(titleOf(['あ'.repeat(300)])).toHaveLength(120);
});
