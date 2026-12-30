import { fillTemplate } from '@brigadasos/nadeshiko-shared/ankiTemplate';
import { describe, expect, test } from 'vitest';
import { cardOfTheirs, ownScene, scene, studyCard } from '../../test/study-fixtures';
import { type CardLook, OPEN_LOOK } from './study';
import { cardFace, type FaceContext } from './studyCardFace';
import { asksWith, type CardFront, nadeshikoFields, nadeshikoNoteType } from './studyNoteType';

const CONTEXT: FaceContext = {
  preference: { order: ['en'], fallback: [], labels: 'en', tags: 'en' },
  translations: [{ language: 'EN', covered: false }],
  mediaName: (media) => media.nameEn,
  t: (key) => key,
  origin: 'https://nadeshiko.test',
};
const face = cardFace(studyCard(), CONTEXT);

const OPTIONS = {
  showReadings: true,
  coverTranslation: false,
  showTranslation: 'Show translation',
  showSentence: 'Show sentence',
  look: OPEN_LOOK,
  byEar: { label: 'By ear', question: 'Do you understand it?' },
};

/** The text of a side, as Anki fills it in. */
function side(
  which: 'front' | 'back',
  front: CardFront | 'sound',
  card = face,
  coverTranslation = false,
  look: Partial<CardLook> = {},
): string {
  const type = nadeshikoNoteType({ ...OPTIONS, coverTranslation, look: { ...OPEN_LOOK, ...look } });
  const values = nadeshikoFields(card, front);
  const fields = new Map(type.fields.map((name, index) => [name, values[index] ?? '']));
  return fillTemplate(type[which], fields, { isBack: which === 'back' });
}
const text = (html: string) =>
  html
    .replace(/<rt>.*?<\/rt>|<\/?(?:ruby|rb)>/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

describe('the front', () => {
  test.each([
    ['word', '食べる'],
    ['sentence', '毎日パンを 食べる'],
    ['both', '食べる 毎日パンを 食べる'],
  ] as const)('asks with the %s', (front, shown) => {
    expect(text(side('front', front))).toBe(shown);
  });

  test('keeps the sentence covered until it is tapped', () => {
    const html = side('front', 'hint');
    expect(text(html)).toBe('食べる Show sentence 毎日パンを 食べる');
    expect(html).toContain(`<div class="is-covered tappable" onclick="this.classList.remove('is-covered')">`);
    expect(nadeshikoNoteType(OPTIONS).css).toMatch(/\.is-covered \.nd-lines \{ display: none; \}/);
  });

  test('a word written like another has its sentence in sight', () => {
    const asked = (['word', 'sentence', 'both', 'hint'] as const).map((front) => asksWith(front, true));
    expect(asked).toEqual(['both', 'sentence', 'both', 'both']);
    expect(asksWith('hint', false)).toBe('hint');
  });

  test('has the reading and the picture for a reader who moved them there', () => {
    const plain = side('front', 'word');
    expect([plain.includes('<rt>'), plain.includes('<img')]).toEqual([false, false]);
    const full = side('front', 'word', face, false, { frontReading: 'always', picture: 'front' });
    expect([full.includes('<rt>た</rt>'), full.includes('<img src="scene-1.webp">')]).toEqual([true, true]);
    expect(full).not.toContain('is-asked');
    expect(side('front', 'word', face, false, { picture: 'covered' })).toMatch(
      /class="nd-picture[^"]* is-asked tappable"/,
    );
    // Only by ear is the picture nowhere before the answer.
    expect(side('front', 'sound', face, false, { picture: 'front' })).not.toContain('<img');
  });

  test('a card without a scene asks with the word, whatever the reader chose', () => {
    const bare = cardFace(studyCard(undefined, { scene: null }), {
      preference: { order: ['en'], fallback: [], labels: 'en', tags: 'en' },
      translations: [{ language: 'EN', covered: false }],
      mediaName: () => '',
      t: (key) => key,
      origin: '',
    });
    expect(text(side('front', 'sentence', bare))).toBe('食べる');
    expect(text(side('back', 'sentence', bare))).toBe(
      '食べる タ ベ ル 1 Ichidan verb to eat 2 to live on &lt;a salary&gt;',
    );
    // With nothing to hear, a card by ear would be blank, and Anki has no card without a front.
    expect(text(side('front', 'sound', bare))).toBe('食べる');
  });

  test('a card by ear has only the sound, and nothing that gives the answer away', () => {
    expect(text(side('front', 'sound'))).toBe('By ear [sound:scene-1.mp3] Do you understand it?');
    expect(side('front', 'sound')).not.toMatch(/<img|食|パン/);
    expect(side('back', 'sound')).toBe(side('back', 'word'));
  });
});

describe('the back', () => {
  test('shows the word, its meaning, the scene and where it is from', () => {
    const html = side('back', 'word');
    expect(html).toContain('<ruby><rb>食</rb><rt>た</rt></ruby>べる');
    expect(html).toContain('<img src="scene-1.webp">');
    expect(html).toContain('[sound:scene-1.mp3]');
    expect(html).toContain('<a href="https://nadeshiko.test/sentence/scene-1">');
    expect(text(html)).toContain('I eat bread every day.');
  });

  test('shows what the card brought from Anki, whole, and links it to nowhere', () => {
    const html = side('back', 'word', cardFace(cardOfTheirs(), CONTEXT));
    expect(html).toContain('<span class="nd-hear">[sound:word-1.ogg]</span>');
    expect(html).toMatch(/class="nd-picture [^"]*is-own"/);
    expect(html).toContain('nd-back has-scene has-picture');
    expect(text(html)).toContain('The cat ate &lt;the bread&gt;.');
    expect(html).not.toContain('nd-source');
  });

  test('has room for the scene only when there is something of it', () => {
    const classes = (own: Parameters<typeof ownScene>[0]) =>
      /class="nd nd-back([^"]*)"/.exec(
        side('back', 'word', cardFace(cardOfTheirs({ own: ownScene(own) }), CONTEXT)),
      )?.[1];
    expect(classes({ sentence: null, picture: null })).toBe(' has-scene');
    expect(classes({ sentence: null, sound: null })).toBe(' has-picture');
  });

  test('leaves out the accent and the picture for a reader who took them out', () => {
    const usual = side('back', 'word');
    expect([usual.includes('nd-pitch'), usual.includes('<img')]).toEqual([true, true]);
    const less = side('back', 'word', face, false, { pitch: false, picture: 'never' });
    expect([less.includes('nd-pitch'), less.includes('<img'), less.includes('has-picture')]).toEqual([
      false,
      false,
      false,
    ]);
  });

  test('covers the translation only for a reader who asked for it', () => {
    expect(text(side('back', 'word', face, true))).toContain('Show translation I eat bread every day.');
    expect(text(side('back', 'word', face, false))).not.toContain('Show translation');
  });
});

test('the readings of the sentence start as the reader has them on the site, and a tap changes them', () => {
  const sentence = (showReadings: boolean) =>
    /<div class="(nd-sentence tappable[^"]*)" lang="ja" onclick="([^"]*)">/.exec(
      nadeshikoNoteType({ ...OPTIONS, showReadings }).back,
    );
  expect(sentence(true)?.[1]).toBe('nd-sentence tappable is-open');
  expect(sentence(false)?.[1]).toBe('nd-sentence tappable');
  expect(sentence(false)?.[2]).toBe("this.classList.toggle('is-open')");
});

test('a sensitive picture is covered until it is tapped', () => {
  const type = nadeshikoNoteType(OPTIONS);
  const fields = new Map([
    ['Picture', '<img src="a.webp">'],
    ['Tags', 'nadeshiko NSFW'],
    ['Link', 'https://nadeshiko.test/sentence/a'],
  ]);
  const picture = /<div class="(nd-picture[^"]*)" onclick="([^"]*)">/.exec(
    fillTemplate(type.back, fields, { isBack: true }),
  );
  expect(picture?.[1]).toBe('nd-picture nadeshiko NSFW');
  expect(picture?.[2]).toBe("this.classList.toggle('is-shown')");
  expect(type.css).toContain('.nd-picture.NSFW img, .nd-picture.is-asked img { filter: blur(28px);');
  expect(type.css).toContain('.nd-picture.is-shown img { filter: none; }');
});

test('a scene with no translation has no empty box for it', () => {
  const shown = scene('scene-1', {
    textEn: { content: null, highlight: null },
    textEs: { content: null, highlight: null },
  });
  const quiet = cardFace(studyCard(undefined, { scene: shown }), {
    preference: { order: ['en'], fallback: [], labels: 'en', tags: 'en' },
    translations: [
      { language: 'EN', covered: false },
      { language: 'ES', covered: false },
    ],
    mediaName: (media) => media.nameEn,
    t: (key) => key,
    origin: '',
  });
  expect(side('back', 'word', quiet)).not.toContain('nd-translation');
  expect(side('back', 'word')).toContain('nd-translation');
});
