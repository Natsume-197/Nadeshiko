import { ankiFsrs6Weights, FSRS6_DEFAULT_WEIGHTS } from '@brigadasos/nadeshiko-shared/fsrs6';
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
const without = (key: 'presets' | 'dayStartHour' | 'minutesWest') => ({ [key]: undefined });

describe.each(['old', 'new'] as const)('a file in the %s layout', (layout) => {
  test('says which decks and fields it has', async () => {
    const { overview } = await open(layout);
    expect(overview.noHistory).toBe(false);
    expect(overview.decks).toEqual([
      { id: '100', name: 'Japanese::Core', kinds: [{ kind: '10', notes: 5, fresh: 3 }] },
      {
        id: '101',
        name: 'Other',
        kinds: [
          { kind: '11', notes: 2, fresh: 0 },
          { kind: '12', notes: 2, fresh: 1 },
          { kind: '13', notes: 1, fresh: 1 },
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
    const { cards, left } = (await open(layout)).read(EVERYTHING);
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
    const said = (meanings: AnkiChoice['meanings']) =>
      collection
        .read({ ...EVERYTHING, meanings, fresh: false })
        .cards.map(({ word, meaning, note }) => [word, meaning, note]);
    expect(said({ [CORE]: 'Meaning' })).toEqual([
      ['食べる', 'to eat', 'たべる'],
      ['飲む', 'to drink', 'のむ'],
      ['猫', undefined, undefined],
      ['一ヶ月', undefined, undefined],
    ]);
    expect(said({})[0]).toEqual(['食べる', undefined, 'たべる']);
  });

  test('gives only the decks, kinds and words that were asked for', async () => {
    const collection = await open(layout);
    const words = (choice: Partial<AnkiChoice>) =>
      collection.read({ ...EVERYTHING, ...choice }).cards.map(({ word }) => word);
    expect(words({ decks: ['100'], fresh: false })).toEqual(['食べる', '飲む']);
    expect(words({ decks: ['101'], fields: { [MINING]: 'Expression' } })).toEqual(['猫', '一ヶ月']);
  });

  test('gives the way they had the deck they study most set up', async () => {
    const fields = { [CORE]: 'Word', [BASIC]: 'Front' };
    expect((await open(layout)).read({ ...EVERYTHING, fields }).settings).toEqual({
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
    expect((await open(layout, { presets })).read({ ...EVERYTHING, fields }).settings?.weights).toEqual(converted);
  });

  test('says nothing of a deck saved without its options', async () => {
    const [ownOptions] = COLLECTION.presets ?? [];
    const decks = COLLECTION.decks.map(({ id, name }) => ({ id, name }));
    const spec = { ...without('dayStartHour'), decks, presets: ownOptions && [ownOptions] };
    expect((await open(layout, spec)).read(EVERYTHING).settings).toBeNull();
  });

  test('counts days from the day it was made here, when it does not say where it was made', async () => {
    const { cards } = (await open(layout, without('minutesWest'))).read(EVERYTHING);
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
    expect(read(choice).cards).toEqual([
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
    expect(read(choice).cards.some((card) => 'own' in card)).toBe(false);
    // One whose cards never had any has nothing to miss.
    expect((await open('new', { media: [] })).overview.noMedia).toBe(false);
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
  expect(read(EVERYTHING).cards).toEqual([
    { word: '猫', state: 'review', dueAt: day(4) + 20 * DAY, days: 20, deck: 'Japanese' },
  ]);
});

test('of a deck of ours, says which cards are heard', async () => {
  const byEar = { label: 'By ear', question: '' };
  const noteType = nadeshikoNoteType({
    showReadings: true,
    coverTranslation: false,
    showTranslation: '',
    showSentence: '',
    look: OPEN_LOOK,
    byEar,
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
    // Neither has a sound, so nothing but its number tells the second one.
    notes: [note('1358280:たべる:reading'), note('1358280:たべる:listening')],
    media: [],
    firstDay: { startsAt: FIRST * 1000, minutesWest: 300, dayStartHour: 4 },
    now: day(2),
  });
  const { read } = readCollection(await openAnkiFile(file, { SQL, unzstd }), 'America/Bogota');
  const [kind] = [String(noteType.id)];
  const eaten = { word: '食べる', reading: 'たべる', wordId: 1_358_280, state: 'new', deck: 'Nadeshiko' };
  expect(read({ decks: ['20'], fields: { [kind]: 'Word' }, meanings: {}, fresh: true }).cards).toEqual([
    eaten,
    { ...eaten, byEar: true },
  ]);
});

test('with more decks than a list can show, the cards go in one', async () => {
  const many = (count: number) => {
    const all = Array.from({ length: count }, (_, i) => ({ id: 500 + i, name: `Deck ${i}` }));
    const notes = all.map(({ id }) => ({ id, kind: CORE, values: ['猫', '', ''], cards: [{ id, deck: id, due: 1 }] }));
    const choice = { ...EVERYTHING, decks: all.map(({ id }) => String(id)) };
    return open('new', { decks: all, notes }).then(({ read }) => read(choice).cards.map(({ deck }) => deck));
  };
  expect(await many(2)).toEqual(['Deck 0', 'Deck 1']);
  expect(new Set(await many(21))).toEqual(new Set([undefined]));
});
