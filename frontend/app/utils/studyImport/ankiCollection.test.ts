import { usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import { ankiFsrs6Weights, FSRS6_DEFAULT_WEIGHTS } from '@brigadasos/nadeshiko-shared/fsrs6';
import { unpackText } from '@brigadasos/nadeshiko-shared/packText';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { beforeAll, describe, expect, test } from 'vitest';
import { type AnkiSpec, ankiFile, unzstd } from '../../../test/anki-file';
import { openAnkiFile } from '../ankiFile';
import { type AnkiNote, ankiPackage } from '../ankiPackage';
import { OPEN_LOOK } from '../study';
import { noteGuid } from '../studyDeck';
import { nadeshikoNoteType } from '../studyNoteType';
import type { AnkiChoice } from './anki';
import { readCollection } from './ankiCollection';

let SQL: SqlJsStatic;
beforeAll(async () => {
  SQL = await initSqlJs();
});

const DAY = 86_400_000;
/** The collection's day 0 is 1 January 2026 in Bogotá. */
const FIRST = Date.UTC(2026, 0, 1, 9) / 1000;
const day = (count: number) => Date.UTC(2026, 0, 1 + count, 17);
const [CORE, MINING, BASIC, ENGLISH] = [10, 11, 12, 13];
const [DEFAULT, STUDIED, SMALL, HELD] = [1, 100, 101, 102];
const good = (at: number, interval: number) => ({ at, ease: 3, interval, factor: 2500, ms: 2000, kind: 1 });

const COLLECTION: AnkiSpec = {
  created: FIRST,
  minutesWest: 300,
  dayStartHour: 5,
  fsrs: true,
  presets: [
    { id: 1, changed: 0, retention: 0.9, learningSteps: [1, 10], relearningSteps: [10], newPerDay: 20 },
    {
      id: 7,
      retention: 0.85,
      weights: [...FSRS6_DEFAULT_WEIGHTS],
      learningSteps: [1.2, 15],
      relearningSteps: [],
      newPerDay: 12,
      longest: 180,
      easyDays: [1, 1, 1, 1, 1, 0.5, 0],
    },
  ],
  decks: [
    { id: DEFAULT, name: 'Default' },
    { id: STUDIED, name: 'Japanese::Core', preset: 7, retention: 88 },
    { id: SMALL, name: 'Other' },
    { id: HELD, name: 'Cram' },
  ],
  kinds: [
    { id: CORE, name: 'Core', fields: ['Word', 'Kana', 'Meaning'], fronts: ['{{Meaning}}', '{{kanji:Word}}'] },
    { id: MINING, name: 'Mining', fields: ['Expression', 'ExpressionReading', 'Info'], fronts: ['{{Expression}}'] },
    { id: BASIC, name: 'Basic', fields: ['Front', 'Back'], fronts: ['{{Front}}'] },
    { id: ENGLISH, name: 'English', fields: ['Front', 'Back'], fronts: ['{{Front}}'] },
  ],
  notes: [
    {
      id: 1,
      kind: CORE,
      values: ['食べる', 'たべる', 'to eat'],
      cards: [
        // Both studied: the one that shows the word is the one that comes.
        { id: 1, deck: STUDIED, ord: 0, type: 2, due: 200, interval: 9, log: [good(day(3), 9)] },
        {
          id: 2,
          deck: STUDIED,
          ord: 1,
          type: 2,
          due: 40,
          interval: 30,
          log: [
            { at: day(2), ease: 1, interval: -60, ms: 90_000 },
            good(day(10), 30),
            // Extra practice, which Anki does not count.
            { ...good(day(11) + 1, 30), kind: 3, factor: 0 },
          ],
        },
      ],
    },
    {
      id: 2,
      kind: CORE,
      values: ['飲む', 'のむ', 'to drink'],
      cards: [
        { id: 3, deck: STUDIED, ord: 0, type: 1, due: day(12) / 1000, log: [good(day(12) - 60_000, -60)] },
        { id: 4, deck: STUDIED, ord: 1, due: 3 },
      ],
    },
    { id: 3, kind: CORE, values: ['見る', 'みる', 'to see'], cards: [{ id: 5, deck: STUDIED, ord: 1, due: 9 }] },
    { id: 4, kind: CORE, values: ['聞く', 'きく', 'to hear'], cards: [{ id: 6, deck: STUDIED, ord: 1, due: 2 }] },
    { id: 5, kind: CORE, values: ['話す', 'はなす', ''], cards: [{ id: 7, deck: STUDIED, ord: 1, queue: -1 }] },
    {
      id: 6,
      kind: MINING,
      values: ['猫', 'ねこ', 'Show 3 <!-- jiten:1467640:0 -->'],
      cards: [
        {
          id: 8,
          deck: HELD,
          type: 2,
          due: -100_000,
          interval: 14,
          home: { deck: SMALL, due: 25 },
          // The answers before this one were deleted.
          log: [{ ...good(day(11), 14), lastInterval: 6 }],
        },
      ],
    },
    {
      id: 7,
      kind: MINING,
      values: ['一ヶ月', 'いっかげつ', ''],
      cards: [{ id: 9, deck: SMALL, type: 2, queue: -1, due: 20, interval: 5, log: [good(day(15), 5)] }],
    },
    {
      id: 8,
      kind: BASIC,
      guid: 'nadeshiko:1358280:たべる',
      values: ['食べる', 'comer'],
      cards: [{ id: 10, deck: SMALL }],
    },
    {
      id: 9,
      kind: BASIC,
      values: ['nothing here', ''],
      cards: [{ id: 11, deck: SMALL, type: 2, due: 5, interval: 2 }],
    },
    { id: 10, kind: ENGLISH, values: ['dog', 'perro'], cards: [{ id: 12, deck: SMALL }] },
  ],
};
const EVERYTHING: AnkiChoice = {
  decks: [String(STUDIED), String(SMALL)],
  fields: { [CORE]: 'Word', [MINING]: 'Expression', [BASIC]: 'Front' },
  meanings: {},
  fresh: true,
};

async function open(layout: 'old' | 'new', spec: Partial<AnkiSpec> = {}) {
  const file = await openAnkiFile(ankiFile(SQL, { ...COLLECTION, ...spec }, layout), { SQL, unzstd });
  return readCollection(file, 'America/Bogota');
}
const without = (key: 'presets' | 'dayStartHour' | 'minutesWest' | 'fsrs') => ({ [key]: undefined });

describe.each(['old', 'new'] as const)('a file in the %s layout', (layout) => {
  test('says which decks and fields it has', async () => {
    const { overview } = await open(layout);
    expect(overview.noHistory).toBe(false);
    expect(overview.decks).toEqual([
      {
        id: '100',
        name: 'Japanese::Core',
        kinds: [{ kind: '10', notes: 5, fresh: 3, cards: 7, freshCards: 4 }],
      },
      {
        id: '101',
        name: 'Other',
        kinds: [
          { kind: '11', notes: 2, fresh: 0, cards: 2, freshCards: 0 },
          { kind: '12', notes: 2, fresh: 1, cards: 2, freshCards: 1 },
          { kind: '13', notes: 1, fresh: 1, cards: 1, freshCards: 1 },
        ],
      },
    ]);
    expect(overview.kinds.map(({ name, guess }) => [name, guess])).toEqual([
      ['Core', 'Word'],
      ['Mining', 'Expression'],
      ['Basic', 'Front'],
      ['English', null],
    ]);
  });

  test('gives one card for each word, with its dates and its history', async () => {
    const { cards, left } = await (await open(layout)).read(EVERYTHING);
    expect(cards).toEqual([
      {
        word: '食べる',
        reading: 'たべる',
        state: 'review',
        dueAt: day(40),
        days: 30,
        addedAt: day(2),
        reviews: [
          [day(2), 1, 90_000, -60],
          [day(10), 3, 2000, 30],
        ],
        deck: 'Japanese',
      },
      {
        word: '飲む',
        reading: 'のむ',
        state: 'learning',
        dueAt: day(12),
        addedAt: day(12) - 60_000,
        reviews: [[day(12) - 60_000, 3, 2000, -60]],
        deck: 'Japanese',
      },
      // Kept in a filtered deck when the file was saved.
      {
        word: '猫',
        reading: 'ねこ',
        wordId: 1_467_640,
        state: 'review',
        dueAt: day(25),
        days: 14,
        addedAt: day(5),
        reviews: [
          [day(5), 0, 0, 6],
          [day(11), 3, 2000, 14],
        ],
        deck: 'Other',
      },
      {
        word: '一ヶ月',
        reading: 'いっかげつ',
        state: 'review',
        paused: true,
        dueAt: day(20),
        days: 5,
        addedAt: day(15),
        reviews: [[day(15), 3, 2000, 5]],
        deck: 'Other',
      },
      { word: '食べる', reading: 'たべる', wordId: 1_358_280, state: 'new', deck: 'Other' },
      { word: '聞く', reading: 'きく', state: 'new', deck: 'Japanese' },
      { word: '見る', reading: 'みる', state: 'new', deck: 'Japanese' },
    ]);
    expect(left).toEqual({ otherCards: 1, pausedNew: 1, noWord: 1, practice: 1 });
  });

  test('gives what the words mean from the field that was chosen, and what was noted of them', async () => {
    const collection = await open(layout, {
      kinds: COLLECTION.kinds.map((kind) =>
        kind.id === CORE ? { ...kind, fields: ['Word', 'Notes', 'Meaning'] } : kind,
      ),
    });
    const said = async (meanings: AnkiChoice['meanings']) =>
      (await collection.read({ ...EVERYTHING, meanings, fresh: false })).cards.map(({ word, meaning, note }) => [
        word,
        meaning,
        note,
      ]);
    expect(await said({ [CORE]: 'Meaning' })).toEqual([
      ['食べる', 'to eat', 'たべる'],
      ['飲む', 'to drink', 'のむ'],
      ['猫', undefined, undefined],
      ['一ヶ月', undefined, undefined],
    ]);
    expect((await said({}))[0]).toEqual(['食べる', undefined, 'たべる']);
  });

  test('gives only the decks, kinds and words that were asked for', async () => {
    const collection = await open(layout);
    const words = async (choice: Partial<AnkiChoice>) =>
      (await collection.read({ ...EVERYTHING, ...choice })).cards.map(({ word }) => word);
    expect(await words({ decks: ['100'], fresh: false })).toEqual(['食べる', '飲む']);
    expect(await words({ decks: ['101'], fields: { [MINING]: 'Expression' } })).toEqual(['猫', '一ヶ月']);
  });

  test('gives the way they had the deck they study most set up', async () => {
    const fields = { [CORE]: 'Word', [BASIC]: 'Front' };
    expect((await (await open(layout)).read({ ...EVERYTHING, fields })).settings).toEqual({
      fsrs: 6,
      weights: FSRS6_DEFAULT_WEIGHTS.map((weight) => expect.closeTo(weight, 5)),
      retention: 0.88,
      dayStartHour: 5,
      newPerDay: 12,
      learningSteps: [1.2, 15],
      relearningSteps: [],
      longestWait: 180,
      weekdayLoad: [0, 1, 1, 1, 1, 1, 0.5],
    });
  });

  test('takes the weights of an Anki that had an older FSRS', async () => {
    const [ownOptions, studied] = COLLECTION.presets ?? [];
    const oldWeights = [0.5, 1.2, 3.3, 14.1, 7.2, 0.5, 1.3, 0.01, 1.5, 0.1, 0.9, 2.1, 0.05, 0.3, 1.4, 0.2, 2.8];
    const presets = ownOptions && studied && [ownOptions, { ...studied, weights: undefined, oldWeights }];
    const converted = ankiFsrs6Weights(oldWeights)?.map((weight) => expect.closeTo(weight, 5));
    expect(converted).toHaveLength(21);
    const fields = { [CORE]: 'Word', [BASIC]: 'Front' };
    const { settings } = await (await open(layout, { presets })).read({ ...EVERYTHING, fields });
    expect(settings?.weights).toEqual(converted);
  });

  describe('gives the FSRS that worked out their dates', () => {
    /** The weights of the preset, whether it says that FSRS is on, and what it remembers of the cards. */
    const there = async (
      weights: Pick<NonNullable<AnkiSpec['presets']>[number], 'weights' | 'newWeights'>,
      { memory, ...spec }: Partial<AnkiSpec> & { memory?: Record<string, number> },
    ) => {
      const presets = COLLECTION.presets?.map((preset) => ({ ...preset, weights: undefined, ...weights }));
      const notes = (spec.notes ?? COLLECTION.notes).map((note) => ({
        ...note,
        cards: note.cards.map((card) => (card.type ? { ...card, memory } : card)),
      }));
      const fields = { [CORE]: 'Word', [BASIC]: 'Front' };
      const { settings } = await (await open(layout, { ...spec, presets, notes })).read({ ...EVERYTHING, fields });
      return [settings?.fsrs, settings?.weights?.length];
    };
    const exported = { fsrs: undefined };
    const older = { weights: [...usualWeights(6)] };
    const newer = { newWeights: [...usualWeights(7)] };
    const six = { s: 9.1, d: 5.2, dr: 0.9 };
    const seven = { s: 9.1, s_int: 8, s_fast: 2.5, d: 5.2 };

    test('by its weights, the newest ones', async () => {
      expect(await there(older, { fsrs: true })).toEqual([6, 21]);
      expect(await there({ ...older, ...newer }, { fsrs: true })).toEqual([7, 34]);
    });

    test('by the memory of its cards, when nobody has optimised it', async () => {
      expect(await there({}, { fsrs: true })).toEqual([6, undefined]);
      expect(await there({}, { ...exported, memory: six })).toEqual([6, undefined]);
      expect(await there({}, { ...exported, memory: seven })).toEqual([7, undefined]);
    });

    test('and none with it off, although its old weights are still there', async () => {
      expect(await there(older, { fsrs: false })).toEqual([undefined, undefined]);
      expect(await there(older, exported)).toEqual([undefined, undefined]);
    });

    test('and nothing in a deck without its history, which is of whoever made it', async () => {
      const notes = COLLECTION.notes.map((note) => ({
        ...note,
        cards: note.cards.map(({ id, deck, ord }) => ({ id, deck, ord, memory: { dr: 0.9, decay: 0.15 } })),
      }));
      expect(await there({}, { ...exported, notes })).toEqual([undefined, undefined]);
    });
  });

  test('says nothing of a deck saved without its options', async () => {
    const [ownOptions] = COLLECTION.presets ?? [];
    const decks = COLLECTION.decks.map(({ id, name }) => ({ id, name }));
    const spec = { ...without('dayStartHour'), ...without('fsrs'), decks, presets: ownOptions && [ownOptions] };
    expect((await (await open(layout, spec)).read(EVERYTHING)).settings).toBeNull();
  });

  test('counts days from the day it was made here, when it does not say where it was made', async () => {
    const { cards } = await (await open(layout, without('minutesWest'))).read(EVERYTHING);
    expect(cards[0]?.dueAt).toBe(day(40));
  });
});

describe('the pictures and sounds of its cards', () => {
  const FIELDS = ['Word', 'Reading', 'Meaning', 'Sentence', 'SentenceMeaning', 'WordAudio', 'SentenceAudio', 'Image'];
  const note = (id: number, values: string[]) => ({
    id,
    kind: MINING,
    values,
    cards: [{ id, deck: STUDIED, due: id }],
  });
  const mined: Partial<AnkiSpec> = {
    kinds: [{ id: MINING, name: 'Mined', fields: FIELDS, fronts: ['{{Word}}'] }],
    notes: [
      note(1, [
        '食べる',
        'たべる',
        'to eat',
        '猫はパンを<b>食べた</b>。',
        'The cat ate the bread.',
        '[sound:taberu.mp3]',
        '[sound:ep01 &amp; cat.mp3]',
        '<img src="cat%201.jpg">',
      ]),
      note(2, ['飲む', 'のむ', 'to drink', '水を飲む。', '', '', '[sound:gone.mp3]', '']),
    ],
    media: [
      { name: 'cat 1.jpg', data: new Uint8Array(2_500) },
      { name: 'ep01 & cat.mp3', data: 'the cat ate' },
      { name: 'taberu.mp3', data: 'taberu' },
    ],
  };
  const choice: AnkiChoice = {
    decks: [String(STUDIED)],
    fields: { [MINING]: 'Word' },
    meanings: { [MINING]: 'Meaning' },
    fresh: true,
  };

  test.each(['old', 'new'] as const)('are named with the sentence they are of: %s layout', async (layout) => {
    const { read, overview } = await open(layout, mined);
    expect(overview.noMedia).toBe(false);
    expect((await read(choice)).cards).toEqual([
      {
        word: '食べる',
        reading: 'たべる',
        state: 'new',
        meaning: 'to eat',
        own: {
          sentence: '猫はパンを食べた。',
          marked: [5, 8],
          translation: 'The cat ate the bread.',
          picture: ['cat 1.jpg', 2_500],
          sound: ['ep01 & cat.mp3', 11],
          wordSound: ['taberu.mp3', 6],
        },
        deck: 'Japanese',
      },
      // Its sound did not come with the file, and a sentence alone is less than a scene of ours.
      { word: '飲む', reading: 'のむ', state: 'new', meaning: 'to drink', deck: 'Japanese' },
    ]);
  });

  test('of a file that was made without them are missed', async () => {
    const { read, overview } = await open('new', { ...mined, media: [] });
    expect(overview.noMedia).toBe(true);
    expect((await read(choice)).cards.some((card) => 'own' in card)).toBe(false);
    // One whose cards never had any has nothing to miss.
    expect((await open('new', { media: [] })).overview.noMedia).toBe(false);
  });
});

describe('a deck that is to look as it does there', () => {
  const kinds: AnkiSpec['kinds'] = [
    {
      id: CORE,
      name: 'Core',
      fields: ['Word', 'Kana', 'Meaning', 'Picture'],
      fronts: ['{{Meaning}}', '{{kanji:Word}}'],
      backs: ['{{FrontSide}}<hr>{{Word}}', '{{Meaning}}<img src="{{Picture}}"><script src="_look.js"></script>'],
      css: '.card { background: url(_paper.png) } @import "_more.css";',
    },
    {
      id: ENGLISH,
      name: 'Gaps',
      fields: ['Text'],
      fronts: ['{{cloze:Text}}'],
      backs: ['{{cloze:Text}}'],
      isCloze: true,
    },
  ];
  const spec: Partial<AnkiSpec> = {
    kinds,
    notes: [
      {
        id: 1,
        kind: CORE,
        values: ['食べる', 'たべる', 'to eat [sound:eat.mp3]', 'cat 1.jpg'],
        tags: ['verb', 'N5'],
        cards: [
          { id: 1, deck: STUDIED, ord: 0, type: 2, due: 200, interval: 9, log: [good(day(3), 9)] },
          { id: 2, deck: STUDIED, ord: 1, type: 2, due: 40, interval: 30, log: [good(day(10), 30)] },
        ],
      },
      // Paused before it was ever studied.
      {
        id: 2,
        kind: CORE,
        values: ['', '', 'Only a <i>picture</i>', ''],
        cards: [
          { id: 3, deck: SMALL, ord: 1, due: 4, queue: -1 },
          { id: 4, deck: SMALL, ord: 0, due: 4 },
        ],
      },
      {
        id: 3,
        kind: ENGLISH,
        values: ['The {{c1::dog}} and the {{c2::cat}}'],
        cards: [
          { id: 6, deck: SMALL, ord: 1, due: 3 },
          { id: 5, deck: SMALL, ord: 0, due: 3 },
        ],
      },
    ],
    media: [
      { name: 'cat 1.jpg', data: new Uint8Array(2_500) },
      { name: 'eat.mp3', data: 'eat' },
      { name: 'nobody.mp3', data: 'x' },
      { name: '_paper.png', data: 'paper' },
      { name: '_look.js', data: 'draw("_drawn.svg", "eat.mp3")' },
      { name: '_drawn.svg', data: 'svg' },
      { name: '_more.css', data: '@font-face { src: url("letters.woff2") }' },
      { name: 'letters.woff2', data: 'letters' },
    ],
  };
  const choice: AnkiChoice = {
    ...EVERYTHING,
    asInAnki: true,
    fields: { [CORE]: 'Word' },
    meanings: { [CORE]: 'Meaning' },
  };

  test.each(['old', 'new'] as const)('comes with all its cards: %s layout', async (layout) => {
    const { cards, left } = await (await open(layout, spec)).read(choice);
    const deck = 'Japanese::Core';
    expect(cards).toEqual([
      // The one that shows the word is of the word, and it is studied here with ours.
      {
        ...{ word: '食べる', reading: 'たべる', meaning: 'to eat', state: 'review', dueAt: day(40), days: 30 },
        ...{ addedAt: day(10), reviews: [[day(10), 3, 2000, 30]], deck: 'Japanese' },
        own: { wordSound: ['eat.mp3', 3] },
        look: { type: 0, note: 1, ord: 1, deck },
      },
      {
        ...{ word: '', state: 'review', dueAt: day(200), days: 9, addedAt: day(3) },
        ...{ reviews: [[day(3), 3, 2000, 9]], deck: 'Japanese', look: { type: 0, note: 1, ord: 0, deck } },
      },
      // In the order of their deck, and those of one note in their own.
      { word: '', state: 'new', deck: 'Other', look: { type: 1, note: 3, ord: 0, deck: 'Other' } },
      { word: '', state: 'new', deck: 'Other', look: { type: 1, note: 3, ord: 1, deck: 'Other' } },
      { word: '', state: 'new', deck: 'Other', look: { type: 0, note: 2, ord: 0, deck: 'Other' } },
      { word: '', state: 'new', paused: true, deck: 'Other', look: { type: 0, note: 2, ord: 1, deck: 'Other' } },
    ]);
    expect(left).toEqual({});
  });

  test.each(['old', 'new'] as const)(
    'brings its templates, what its notes say and their files: %s layout',
    async (layout) => {
      const { types, noteOf } = await (await open(layout, spec)).read(choice);
      const packed = async (data = '') => JSON.parse((await unpackText(data)) ?? 'null');
      expect(
        await Promise.all((types ?? []).map(async ({ data, ...type }) => ({ ...type, is: await packed(data) }))),
      ).toEqual([
        {
          name: 'Core',
          files: [
            ['_paper.png', 5],
            ['_more.css', 40],
            ['_look.js', 29],
            ['letters.woff2', 7],
            // A script can name any file, so only the ones that are of a template count.
            ['_drawn.svg', 3],
          ],
          is: {
            name: 'Core',
            isCloze: false,
            css: kinds[0]?.css,
            fields: ['Word', 'Kana', 'Meaning', 'Picture'].map((name) => ({ name, font: 'Arial', size: 20 })),
            cards: [0, 1].map((ord) => ({
              name: `Card ${ord + 1}`,
              front: kinds[0]?.fronts[ord],
              back: kinds[0]?.backs?.[ord],
            })),
          },
        },
        {
          name: 'Gaps',
          files: [],
          is: {
            name: 'Gaps',
            isCloze: true,
            css: '',
            fields: [{ name: 'Text', font: 'Arial', size: 20 }],
            cards: [{ name: 'Card 1', front: '{{cloze:Text}}', back: '{{cloze:Text}}' }],
          },
        },
      ]);
      const said = async (note: number) => {
        const { data, ...more } = (await noteOf?.(note)) ?? {};
        return { ...more, says: await packed(data) };
      };
      expect(await said(1)).toEqual({
        title: '食べる',
        files: [
          ['eat.mp3', 3],
          ['cat 1.jpg', 2_500],
        ],
        says: { fields: ['食べる', 'たべる', 'to eat [sound:eat.mp3]', 'cat 1.jpg'], tags: 'verb N5' },
      });
      expect(await said(2)).toMatchObject({ title: 'Only a picture', files: [] });
      expect(await said(3)).toMatchObject({ title: 'The dog and the cat', files: [] });
    },
  );

  test('has the words of no kind when none is chosen, and only the studied ones when the others can wait', async () => {
    const collection = await open('new', spec);
    const all = await collection.read({ ...choice, fields: {} });
    expect(all.cards.map(({ word }) => word)).toEqual(['', '', '', '', '', '']);
    const { cards, types } = await collection.read({ ...choice, decks: [String(STUDIED)], fresh: false });
    expect(cards.map(({ look }) => look?.ord)).toEqual([1, 0]);
    // Only the kinds of note of those decks.
    expect(types?.map(({ name }) => name)).toEqual(['Core']);
  });
});

test('a file saved without its history says so', async () => {
  const notes = COLLECTION.notes.map((note) => ({ ...note, cards: note.cards.map(({ id, deck }) => ({ id, deck })) }));
  expect((await open('new', { notes })).overview.noHistory).toBe(true);
});

test('a new card whose date was set by hand has the days until it', async () => {
  const log = [{ at: day(4), ease: 0, factor: 2500, kind: 4 }];
  const cards = [{ id: 1, deck: STUDIED, type: 2, due: 24, log }];
  const { read } = await open('new', { notes: [{ id: 1, kind: CORE, values: ['猫', '', ''], cards }] });
  expect((await read(EVERYTHING)).cards).toEqual([
    { word: '猫', state: 'review', dueAt: day(4) + 20 * DAY, days: 20, deck: 'Japanese' },
  ]);
});

test('of a deck of ours, knows the word of each note by its number', async () => {
  const noteType = nadeshikoNoteType({
    showReadings: true,
    coverTranslation: false,
    showTranslation: '',
    showSentence: '',
    look: OPEN_LOOK,
  });
  const note = (key: string): AnkiNote => ({
    guid: noteGuid(key),
    addedAt: day(1),
    fields: noteType.fields.map((name) => (name === 'Word' ? '食べる' : '')),
    tags: [],
    card: { type: 0, suspended: false, due: 1, intervalDays: 0, reps: 0, lapses: 0, stepsLeft: 0, memory: null },
    reviews: [],
  });
  const file = await ankiPackage(SQL, {
    deck: { id: 20, name: 'Nadeshiko' },
    preset: {
      id: 30,
      name: 'Nadeshiko',
      retention: 0.9,
      weights: [],
      learningSteps: [10],
      relearningSteps: [10],
      newPerDay: 10,
      maxIntervalDays: 36_500,
    },
    noteType,
    notes: [note('1358280:たべる:reading')],
    media: [],
    firstDay: { startsAt: FIRST * 1000, minutesWest: 300, dayStartHour: 4 },
    now: day(2),
  });
  const { read } = readCollection(await openAnkiFile(file, { SQL, unzstd }), 'America/Bogota');
  const [kind] = [String(noteType.id)];
  const eaten = { word: '食べる', reading: 'たべる', wordId: 1_358_280, state: 'new', deck: 'Nadeshiko' };
  expect((await read({ decks: ['20'], fields: { [kind]: 'Word' }, meanings: {}, fresh: true })).cards).toEqual([eaten]);
});

test('with more decks than a list can show, the cards go in one', async () => {
  const many = (count: number) => {
    const all = Array.from({ length: count }, (_, i) => ({ id: 500 + i, name: `Deck ${i}` }));
    const notes = all.map(({ id }) => ({ id, kind: CORE, values: ['猫', '', ''], cards: [{ id, deck: id, due: 1 }] }));
    const choice = { ...EVERYTHING, decks: all.map(({ id }) => String(id)) };
    return open('new', { decks: all, notes })
      .then(({ read }) => read(choice))
      .then(({ cards }) => cards.map(({ deck }) => deck));
  };
  expect(await many(2)).toEqual(['Deck 0', 'Deck 1']);
  expect(new Set(await many(21))).toEqual(new Set([undefined]));
});
