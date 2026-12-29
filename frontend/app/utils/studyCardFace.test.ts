import { describe, expect, test } from 'vitest';
import { cardOfTheirs, ownScene, scene, studyCard, TABERU } from '../../test/study-fixtures';
import { cardFace, type FaceContext, faceFiles, wordReading } from './studyCardFace';

const context: FaceContext = {
  preference: { order: ['es', 'en'], fallback: [], labels: 'en', tags: 'en' },
  translations: [
    { language: 'ES', covered: false },
    { language: 'EN', covered: false },
  ],
  mediaName: (media) => media.nameEn,
  t: (key, values) => `${key}${values ? `(${Object.values(values).join(',')})` : ''}`,
  origin: 'https://nadeshiko.test',
};

describe('faceFiles', () => {
  test('names the files as the site’s Anki export does', () => {
    expect(faceFiles(studyCard())).toEqual({
      picture: { url: 'https://cdn.test/scene-1.webp', name: 'scene-1.webp' },
      sound: { url: 'https://cdn.test/scene-1.mp3', name: 'scene-1.mp3' },
      word: null,
      words: [{ url: 'https://cdn.test/pitch/taberu-2.opus', name: 'nadeshiko-word-タベル-2.opus' }],
    });
  });

  test('a word without a scene or a recording asks for nothing', () => {
    const word = { ...TABERU, pitch: [{ downstep: 2 }] };
    expect(faceFiles(studyCard(undefined, { scene: null, word }))).toEqual({
      picture: null,
      sound: null,
      word: null,
      words: [],
    });
  });

  test("the reader's own keep the name they have here, before those of a scene of ours", () => {
    expect(faceFiles(cardOfTheirs({ scene: scene() }))).toMatchObject({
      picture: { url: '/d/own.v1.pass/picture-1.jpg', name: 'picture-1.jpg' },
      sound: { url: '/d/own.v1.pass/sound-1.mp3', name: 'sound-1.mp3' },
      word: { url: '/d/own.v1.pass/word-1.ogg', name: 'word-1.ogg' },
    });
  });
});

test('wordReading is hiragana for kanji, as it is for letters, and empty for a word already in kana', () => {
  expect(wordReading({ headword: '食べる', reading: 'タベル' })).toBe('たべる');
  expect(wordReading({ headword: 'Ｔシャツ', reading: 'ティーシャツ' })).toBe('ティーシャツ');
  expect(wordReading({ headword: 'スル', reading: 'スル' })).toBe('');
});

describe('cardFace', () => {
  test('fills every part of the card', () => {
    const face = cardFace(studyCard(), context);
    expect(face).toMatchObject({
      word: '食べる',
      furigana: '食[た]べる',
      reading: 'たべる',
      note: '',
      sentence: '毎日パンを<b>食べる</b>',
      sentenceFurigana: '毎日[まいにち]パンを<b>食[た]べる</b>',
      translation: '<div lang="es">Como pan todos los días.</div><div lang="en">I eat bread every day.</div>',
      picture: '<img src="scene-1.webp">',
      sentenceAudio: '[sound:scene-1.mp3]',
      source: 'Bread &amp; Co · searchpage.main.labels.episode(1) · 0:01:23',
      link: 'https://nadeshiko.test/sentence/scene-1',
    });
    expect(face.pitch).toContain('<audio preload="none" src="nadeshiko-word-タベル-2.opus"></audio>');
    expect(face.pitch).toContain('aria-label="タベル [2]"');
  });

  test('one the reader brought has its own sentence, picture and sounds, and no page of ours to go to', () => {
    expect(cardFace(cardOfTheirs(), context)).toMatchObject({
      word: '食べる',
      wordAudio: '[sound:word-1.ogg]',
      sentence: '猫はパンを<b>食べた</b>。',
      sentenceFurigana: '猫[ねこ]はパンを<b>食[た]べた</b>。',
      translation: '<div lang="und">The cat ate &lt;the bread&gt;.</div>',
      picture: '<img src="picture-1.jpg">',
      sentenceAudio: '[sound:sound-1.mp3]',
      source: '',
      link: '',
    });
    const bare = cardFace(cardOfTheirs({ own: ownScene({ sentence: null, translation: null, sound: null }) }), context);
    expect(bare).toMatchObject({ sentence: '', sentenceFurigana: '', translation: '', sentenceAudio: '' });
    expect(bare.picture).not.toBe('');
  });

  test('the translation they brought is covered, or left out, like the ones they read', () => {
    const translation = (translations: FaceContext['translations']) =>
      cardFace(cardOfTheirs(), { ...context, translations }).translation;
    expect(translation([{ language: 'ES', covered: true }])).toContain(
      'study.review.showTranslation</summary><div lang="und">',
    );
    expect(translation([])).toBe('');
  });

  test('the meanings are in the reader’s languages, numbered, with the dictionary’s text escaped', () => {
    expect(cardFace(studyCard(), context).meaning).toBe(
      '<ol class="nd-senses">' +
        '<li><span class="nd-number">1</span><span class="nd-gloss"><span class="nd-pos">Ichidan verb</span>' +
        '<span lang="es">comer</span><span lang="en">to eat</span></span></li>' +
        '<li><span class="nd-number">2</span><span class="nd-gloss"><span lang="en">to live on &lt;a salary&gt;</span></span></li>' +
        '</ol>',
    );
  });

  test('past three meanings, the rest are folded', () => {
    const senses = ['one', 'two', 'three', 'four', 'five'].map((text) => ({ definitions: [{ lang: 'en', text }] }));
    const word = { ...TABERU, entries: [{ dictionary: 'jmdict', senses }] };
    const { meaning } = cardFace(studyCard(undefined, { word }), context);
    const [shown = '', folded = ''] = meaning.split('<details class="nd-more">');
    expect(shown).toContain('three');
    expect(shown).not.toContain('four');
    expect(folded).toContain('study.review.moreMeanings(2)</summary>');
    expect(folded).toContain('<span class="nd-number">5</span>');
  });

  test('the reader’s own meaning takes the dictionary’s place, and their text is never markup', () => {
    const face = cardFace(studyCard(undefined, { meaning: 'comer\n<b>rico</b>', note: 'a & b' }), context);
    expect(face.meaning).toBe('<div class="nd-own">comer<br>&lt;b&gt;rico&lt;/b&gt;</div>');
    expect(face.note).toBe('a &amp; b');
    const note = 'See <this> (https://a.test/?v=1&t=2).\nIt is short.';
    expect(cardFace(studyCard(undefined, { note }), context).note).toBe(
      'See &lt;this&gt; (<a href="https://a.test/?v=1&amp;t=2">https://a.test/?v=1&amp;t=2</a>).<br>It is short.',
    );
  });

  test('what could not be downloaded is left out', () => {
    const face = cardFace(studyCard(), context, ({ name }) => (name.endsWith('.webp') ? name : null));
    expect(face.picture).toBe('<img src="scene-1.webp">');
    expect(face.sentenceAudio).toBe('');
    expect(face.pitch).not.toContain('<audio');
  });

  test('on the site a card names each file by its address', () => {
    const face = cardFace(studyCard(), context, (file) => file.url);
    expect(face.picture).toBe('<img src="https://cdn.test/scene-1.webp">');
    expect(face.sentenceAudio).toBe('[sound:https://cdn.test/scene-1.mp3]');
  });

  test('a covered translation opens when it is tapped, one language at a time', () => {
    const translations = [
      { language: 'ES' as const, covered: true },
      { language: 'EN' as const, covered: false },
    ];
    expect(cardFace(studyCard(), { ...context, translations }).translation).toBe(
      '<details class="nd-covered"><summary class="tappable">study.review.showTranslation</summary>' +
        '<div lang="es">Como pan todos los días.</div></details><div lang="en">I eat bread every day.</div>',
    );
  });

  test('without a scene only the word is left', () => {
    const face = cardFace(studyCard(undefined, { scene: null }), context);
    expect([face.word, face.sentence, face.translation, face.source, face.link]).toEqual(['食べる', '', '', '', '']);
  });

  test('a word whose readings are not aligned gets the whole reading at once', () => {
    const word = { ...TABERU, headword: '田舎', reading: 'イナカ', furigana: undefined };
    expect(cardFace(studyCard(undefined, { word }), context).furigana).toBe('田舎[いなか]');
  });

  test('a match that ends inside a reading keeps the reading whole', () => {
    const shown = scene();
    shown.segment.textJa.tokens = [
      {
        s: '食べ物',
        d: '食べ物',
        r: '',
        b: 0,
        e: 3,
        p: '名詞',
        f: [{ t: '食', r: 'た' }, { t: 'べ' }, { t: '物', r: 'もの' }],
      },
    ];
    shown.segment.textJa.content = '食べ物屋';
    shown.wordTokens = [0];
    expect(cardFace(studyCard(undefined, { scene: shown }), context).sentenceFurigana).toBe(
      '<b>食[た]べ 物[もの]</b>屋',
    );
  });
});
