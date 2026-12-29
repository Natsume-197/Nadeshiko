import { describe, expect, test } from 'vitest';
import { ownScene, studyCard, TABERU } from '../../test/study-fixtures';
import { dictionaryPages } from './cardDictionaries';
import type { FaceContext } from './studyCardFace';
import type { CardFront } from './studyNoteType';
import { ankiFields, type CardTemplate, templateFields, templateSide } from './studyTemplate';

const context: FaceContext = {
  preference: { order: ['en'], fallback: [], labels: 'en', tags: 'en' },
  translations: [{ language: 'EN', covered: false }],
  mediaName: (media) => media.nameEn,
  t: (key) => key,
  origin: 'https://nadeshiko.test',
};
const card = (overrides = {}) => studyCard(undefined, { word: { ...TABERU, frequency: 155 }, ...overrides });
const fieldsOf = (id: 'kiku' | 'lapis' | 'senren', overrides = {}, front: CardFront = 'word') =>
  Object.fromEntries(templateFields(id, card(overrides), context, front));

describe('the fields of a card', () => {
  test('Kiku', () => {
    const { MainDefinition, ...fields } = fieldsOf('kiku');
    expect(fields).toEqual({
      Expression: '食べる',
      ExpressionFurigana: '食[た]べる',
      ExpressionReading: 'たべる',
      ExpressionAudio: '[sound:nadeshiko-word-タベル-2.opus]',
      Sentence: '毎日パンを<b>食べる</b>',
      SentenceFurigana: '毎日[まいにち]パンを<b>食[た]べる</b>',
      SentenceTranslation: '<div lang="en">I eat bread every day.</div>',
      SentenceAudio: '[sound:scene-1.mp3]',
      Picture: '<img src="scene-1.webp">',
      PitchPosition: '2',
      PitchCategories: 'nakadaka',
      FreqSort: '155',
      Frequency: '<ul style="text-align: left;"><li>Nadeshiko: 155</li></ul>',
      MiscInfo:
        '<a href="https://nadeshiko.test/sentence/scene-1">Bread &amp; Co · searchpage.main.labels.episode · 0:01:23</a>',
      IsSentenceCard: '',
      IsWordAndSentenceCard: '',
      IsClickCard: '',
    });
    expect(MainDefinition).toContain('to eat');
    expect(MainDefinition).toContain('to live on &lt;a salary&gt;');
  });

  test('what the reader brought takes the place of our scene, and its recording of the word that of the dictionary', () => {
    const theirs = { scene: null, own: ownScene(), wordSound: '/d/own.v1.pass/word-1.ogg' };
    expect(fieldsOf('kiku', theirs)).toMatchObject({
      ExpressionAudio: '[sound:word-1.ogg]',
      Sentence: '猫はパンを<b>食べた</b>。',
      SentenceTranslation: '<div lang="und">The cat ate &lt;the bread&gt;.</div>',
      SentenceAudio: '[sound:sound-1.mp3]',
      Picture: '<img src="picture-1.jpg">',
      MiscInfo: '',
    });
    const alone = { ...theirs, own: ownScene({ sentence: null }) };
    expect(fieldsOf('kiku', alone, 'sentence').IsSentenceCard).toBe('');
  });

  test('Lapis has no place for the translation or the reader’s note, so they go under the meaning', () => {
    const fields = fieldsOf('lapis', { note: 'like a horse' });
    const { MainDefinition = '' } = fields;
    expect(Object.keys(fields)).not.toContain('SentenceTranslation');
    expect(MainDefinition.indexOf('to eat')).toBeLessThan(MainDefinition.indexOf('I eat bread every day.'));
    expect(MainDefinition.indexOf('I eat bread every day.')).toBeLessThan(MainDefinition.indexOf('like a horse'));
    // By its name, or it would read as one more thing that the word means.
    expect(MainDefinition).toMatch(/>study\.edit\.note<\/div>like a horse<\/div>$/);
    expect(fieldsOf('lapis').MainDefinition).not.toContain('study.edit.note');
  });

  test('Senren calls them by other names, and has a place for the note', () => {
    const fields = fieldsOf('senren', { note: 'like a horse', meaning: 'comer' });
    expect(fields).toMatchObject({
      word: '食べる',
      reading: 'たべる',
      wordAudio: '[sound:nadeshiko-word-タベル-2.opus]',
      definition: '<div class="nd-own">comer</div>',
      notes: 'like a horse',
      sentenceTranslation: '<div lang="en">I eat bread every day.</div>',
      pitchPositions: '2',
      freqSort: '155',
    });
  });

  test('Senren draws the accent over the reading, so a word in kana brings itself as one', () => {
    const NARU = { ...TABERU, headword: 'なる', reading: 'ナル', furigana: [{ text: 'なる' }] };
    expect(fieldsOf('senren', { word: NARU })).toMatchObject({ word: 'なる', reading: 'なる' });
    expect(fieldsOf('senren', { word: { ...NARU, headword: 'パン', reading: 'パン' } }).reading).toBe('パン');
    // Without an accent it would only be written twice.
    const TV = { ...NARU, headword: 'テレビ', reading: 'テレビ', pitch: [] };
    expect(fieldsOf('senren', { word: TV }).reading).toBe('');
    // Not one in Latin letters: the line goes over the sounds.
    const SHIRT = { ...NARU, headword: 'Ｔシャツ', reading: 'ティーシャツ', furigana: undefined };
    expect(fieldsOf('senren', { word: SHIRT }).reading).toBe('ティーシャツ');
    // The others take it from the furigana.
    expect(fieldsOf('lapis', { word: NARU })).toMatchObject({ ExpressionFurigana: 'なる', ExpressionReading: '' });
  });

  test('only says the language of a meaning when there is more than one', () => {
    const spoken = (order: Array<'en' | 'es'>) =>
      templateFields('lapis', card(), { ...context, preference: { ...context.preference, order } }, 'word').get(
        'MainDefinition',
      );
    expect(spoken(['en'])).not.toContain('nd-gloss-lang');
    expect(spoken(['en', 'es'])).toContain('nd-gloss-lang');
  });
});

describe('the dictionaries of the reader', () => {
  const page = (id: number, more: object = {}) => {
    const definitions = [{ lang: 'ja', text: `meaning <${id}>`, ...more }];
    const entry = { dictionary: `custom:${id}`, dictionaryName: `Dictionary "${id}"`, senses: [{ definitions }] };
    return dictionaryPages({ ...TABERU, entries: [entry] }, context.preference, 12);
  };
  const withPages = (id: 'kiku' | 'lapis' | 'senren', count: number, overrides = {}) => {
    const pages = Array.from({ length: count }, (_, i) => page(i + 1)).flat();
    return Object.fromEntries(templateFields(id, card(overrides), context, 'word', undefined, pages));
  };
  const namesIn = (html = '') =>
    [...html.matchAll(/data-dictionary="Dictionary &quot;(\d+)&quot;"/g)].map(([, name]) => name);

  test.each([
    ['kiku', 'MainDefinition', 'Glossary'],
    ['lapis', 'MainDefinition', 'Glossary'],
    ['senren', 'definition', 'glossary'],
  ] as const)('%s has the first as its main one and the rest after it, once each', (id, main, glossary) => {
    const fields = withPages(id, 20);
    expect(namesIn(fields[main])).toEqual(['1']);
    expect(namesIn(fields[glossary])).toEqual(Array.from({ length: 19 }, (_, i) => String(i + 2)));
    expect(fields[main]).toContain('meaning &lt;1&gt;');
    expect(withPages(id, 1)).not.toHaveProperty(glossary);
  });

  test('what the reader wrote themself goes before all of them', () => {
    const fields = withPages('kiku', 3, { meaning: 'comer' });
    expect(fields.MainDefinition).toBe('<div class="nd-own">comer</div>');
    expect(fields).not.toHaveProperty('Glossary');
  });

  test('keep their own layout, by the names Yomitan gives it, and nothing that does something', () => {
    const structuredContent = [
      {
        tag: 'div',
        data: { content: 'glossary', scClass: 'tag', 使い分け: 'x' },
        style: { fontWeight: 'bold', color: 'red;top:0' },
        content: 'a\nb',
      },
      { tag: 'script', content: '<x>' },
      { tag: 'a', href: 'javascript:alert(1)', content: 'one' },
      { tag: 'a', href: 'https://a.test/?a="b', content: 'two' },
    ];
    const html = templateFields('kiku', card(), context, 'word', undefined, page(1, { structuredContent })).get(
      'MainDefinition',
    );
    expect(html).toContain(
      '<div style="font-weight:bold" data-sc-content="glossary" data-sc-sc-class="tag" data-sc使い分け="x">a<br>b</div>',
    );
    expect(html).toContain('<span>&lt;x&gt;</span><a>one</a><a href="https://a.test/?a=&quot;b">two</a>');
  });
});

describe('what the front asks with', () => {
  const asks = (id: 'kiku' | 'lapis' | 'senren', front: CardFront, overrides = {}) => {
    const fields = fieldsOf(id, overrides, front);
    return [fields.IsSentenceCard ?? fields.sentenceCard, fields.IsWordAndSentenceCard, fields.IsClickCard];
  };

  test.each([
    ['kiku', 'word', ['', '', '']],
    ['kiku', 'sentence', ['x', '', '']],
    ['kiku', 'both', ['', 'x', '']],
    ['kiku', 'hint', ['', '', 'x']],
    ['lapis', 'both', ['', 'x', '']],
    ['lapis', 'hint', ['', '', 'x']],
    // Senren has no card with both; the sentence on its own also says which word it is.
    ['senren', 'both', ['x', undefined, undefined]],
    // Its sentence opens with a tap on the word in all of them.
    ['senren', 'hint', ['', undefined, undefined]],
    ['senren', 'word', ['', undefined, undefined]],
  ] as const)('%s, %s', (id, front, expected) => {
    expect(asks(id, front)).toEqual(expected);
  });

  test('without a scene it can only be the word', () => {
    for (const front of ['sentence', 'both', 'hint'] as const)
      expect(asks('kiku', front, { scene: null })).toEqual(['', '', '']);
  });
});

describe('a side, as Anki hands it to its page', () => {
  const template: CardTemplate = {
    id: 1,
    name: 'T',
    card: 'Mining',
    fields: [],
    css: '.a{}',
    front: '{{Expression}}',
    back: '{{SentenceAudio}}<p class="{{Tags}}" id="{{CardID}}">{{furigana:ExpressionFurigana}}</p>{{ExpressionAudio}}',
  };
  const fields = templateFields('kiku', card(), context, 'word', (file) => file.url);
  for (const [name, value] of ankiFields('1358280:たべる:reading', ['nadeshiko', 'NSFW'])) fields.set(name, value);

  test('the front has its styles and no sounds', () => {
    const front = templateSide('kiku', template, fields, false, context.t);
    expect(front).toEqual({ html: '<style>.a{}</style>食べる', sounds: [] });
  });

  test('the back has a button for each sound, in the order it shows them', () => {
    const { html, sounds } = templateSide('kiku', template, fields, true, context.t);
    expect(sounds).toEqual(['https://cdn.test/scene-1.mp3', 'https://cdn.test/pitch/taberu-2.opus']);
    expect(html).toContain(`onclick="pycmd('play:a:0'); return false;"`);
    expect(html).toContain('<p class="nadeshiko NSFW" id="1358280"><ruby><rb>食</rb><rt>た</rt></ruby>べる</p>');
    expect(html.indexOf('play:a:0')).toBeLessThan(html.indexOf('play:a:1'));
    expect(html).not.toContain('[sound:');
  });

  test('Senren has the note open and by its name, after what its own styles say', () => {
    const css = ':root { --notes-default-expanded: false; }';
    const { html } = templateSide('senren', { ...template, css }, fields, true, () => 'Nota');
    expect(html).toContain(`<style>${css}:root{--notes-default-expanded:true}`);
    expect(html).toContain('.notes::before{content:"Nota";');
  });
});
