import type { ImportedLook, ImportedNoteType } from '@brigadasos/nadeshiko-shared/studyImport';
import { expect, test } from 'vitest';
import { exportedCard, NOON, settings } from '../../../test/study-fixtures';
import { backupFile } from '../studyFiles';
import { isBackup, readBackup } from './backup';
import { chunkOf } from './cards';

const DAY = 86_400_000;
/** What the reader gets back from the file that Settings gives them. */
const backup = (cards: ReturnType<typeof exportedCard>[], types?: ReadonlyMap<number, ImportedNoteType>) =>
  JSON.parse(
    backupFile({ cards: [], next: null, settings: settings({ dayStartHour: 5 }), decks: [] }, cards, NOON, types),
  );

test('tells its file from others', () => {
  expect(isBackup(backup([]))).toBe(true);
  expect(isBackup({ cards: [] })).toBe(false);
});

test('a card comes back whole, with the ids of its answers', () => {
  const at = NOON - DAY;
  const answer = { id: 'an-id', at, rating: 3, interval: 12, ms: 2300, state: 2, segment: 'abcdef', origin: 'web' };
  const card = exportedCard({ reviews: [answer, { ...answer, id: 'before', at: at - DAY, segment: null }] });
  const { cards, left } = readBackup(backup([card]));
  expect(left).toEqual({});
  expect(cards).toHaveLength(1);
  expect(cards[0]).toMatchObject({
    key: '1358280:たべる:reading',
    word: '食べる',
    reading: 'たべる',
    wordId: 1_358_280,
    addedAt: card.addedAt,
    addedFrom: 'list',
    deck: 'Immersion',
  });
  expect(cards[0]?.reviews).toEqual([
    [at - DAY, 3, 2300, 12, 'before', null, 'web'],
    [at, 3, 2300, 12, 'an-id', 'abcdef', 'web'],
  ]);
});

test('keeps what the reader did with a card', () => {
  const { cards } = readBackup(
    backup([
      exportedCard({
        suspended: true,
        pinned: true,
        segment: 'abcdef',
        meaning: 'comer',
        note: 'mi nota',
        schedule: { ...exportedCard().schedule, state: 'review', intervalDays: 12, dueAt: NOON + DAY },
      }),
    ]),
  );
  expect(cards[0]).toMatchObject({
    paused: true,
    pinned: true,
    segment: 'abcdef',
    meaning: 'comer',
    note: 'mi nota',
    state: 'review',
    days: 12,
    dueAt: NOON + DAY,
  });
});

test('what a card brought from another app is asked for again, by its names there', () => {
  const own = {
    sentence: '猫はパンを食べた。',
    marked: [5, 8] as [number, number],
    translation: 'The cat ate the bread.',
    picture: ['cat.jpg', 1_234] as [string, number],
    wordSound: ['taberu.mp3', 0] as [string, number],
  };
  const { cards } = readBackup(backup([exportedCard({ own }), exportedCard({ own: { sentence: 'alone' } })]));
  expect(cards[0]?.own).toEqual(own);
  expect(cards[1]).not.toHaveProperty('own');
});

test('a new card has no date, and one relearnt is being learnt', () => {
  const { schedule } = exportedCard();
  const read = readBackup(
    backup([
      exportedCard({ schedule: { ...schedule, state: 'new', dueAt: NOON }, reviews: [] }),
      exportedCard({ schedule: { ...schedule, state: 'relearning', dueAt: NOON } }),
    ]),
  );
  expect(read.cards[0]).toMatchObject({ state: 'new' });
  expect(read.cards[0]).not.toHaveProperty('dueAt', NOON);
  expect(read.cards[1]).toMatchObject({ state: 'learning', dueAt: NOON });
});

test('brings the way they had it set up', () => {
  const file = backup([exportedCard()]);
  const usual = {
    fsrs: 7,
    weights: undefined,
    retention: 0.9,
    dayStartHour: 5,
    newPerDay: 10,
    learningSteps: [10],
    relearningSteps: [10],
    weekdayLoad: [1, 1, 1, 1, 1, 1, 1],
  };
  expect(readBackup(file).settings).toEqual({ ...usual, longestWait: undefined });
  Object.assign(file.settings.options, { longestWait: 180, weekdayLoad: [0, 1, 1, 1, 1, 1, 0.5] });
  expect(readBackup(file).settings).toEqual({ ...usual, longestWait: 180, weekdayLoad: [0, 1, 1, 1, 1, 1, 0.5] });
});

test('leaves out a card without a word', () => {
  const { cards, left } = readBackup(backup([exportedCard(), exportedCard({ key: 'nothing' })]));
  expect(cards).toHaveLength(1);
  expect(left).toEqual({ noWord: 1 });
});

test('the cards of a deck of Anki come back with their design, and what a note says is told once', async () => {
  const basic: ImportedNoteType = { name: 'Basic', data: 'tbasic', files: [['_basic.css', 90]] };
  const cloze: ImportedNoteType = { name: 'Cloze', data: 'tcloze', files: [] };
  // The last import brought again the kind of note that was here.
  const types = new Map([
    [31, basic],
    [32, cloze],
    [48, structuredClone(basic)],
  ]); // prettier-ignore
  const look = (type: number, note: number, ord: number): ImportedLook => ({
    type,
    note,
    ord,
    deck: 'Mining::Old',
    text: { title: `Note ${note}`, data: `tsays ${note}`, files: [['cat.jpg', 1_234]] },
  });
  const cards = [
    exportedCard({ look: look(48, 700, 0) }),
    exportedCard(),
    exportedCard({ key: 'note:jg.2', word: 'Note 700', look: look(48, 700, 1) }),
    exportedCard({ key: 'note:m8.1', word: 'Note 800', look: look(32, 800, 0) }),
  ];
  const file = backup(cards, types);
  expect(file.noteTypes).toEqual([basic, cloze]);
  expect(file.cards.map(({ look: one }: { look?: ImportedLook }) => [one?.type, one?.text?.title])).toEqual([
    [0, 'Note 700'],
    [undefined, undefined],
    [0, undefined],
    [1, 'Note 800'],
  ]);

  const read = readBackup(file);
  expect(read.types).toEqual([basic, cloze]);
  const { cards: sent } = JSON.parse((await chunkOf(read, 0)).body);
  expect(sent.map(({ look: one }: { look?: ImportedLook }) => one)).toEqual([
    { ...look(0, 700, 0) },
    undefined,
    { ...look(0, 700, 1), text: undefined },
    { ...look(1, 800, 0) },
  ]);
  expect(sent[2]).toMatchObject({ key: 'note:jg.2', word: 'Note 700' });
});

test('a design that cannot be read does not take its card with it', async () => {
  const types = new Map([[1, { name: 'Basic', data: 'tbasic', files: [] }]]);
  const text = { data: 'tsays', files: [] };
  const file = backup(
    [
      exportedCard({ look: { type: 1, note: 700, ord: 0, text } }),
      exportedCard({ look: { type: 1, note: 800, ord: 0, text } }),
      exportedCard({ look: { type: 1, note: 900, ord: 0, text } }),
    ],
    types,
  );
  file.cards[1].look.text.data = '?';
  file.cards[2].look.type = 9;
  const { cards } = readBackup(file);
  expect(cards.map(({ look }) => look?.note)).toEqual([700, undefined, undefined]);
  // With none of its kinds of note, it is a backup of before there were any.
  file.noteTypes = 'none';
  expect(readBackup(file)).not.toHaveProperty('types');
  expect(readBackup(file).cards.every((card) => !('look' in card))).toBe(true);
});
