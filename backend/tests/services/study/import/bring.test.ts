import { beforeEach, describe, expect, it, vi } from 'vitest';

/** How many of our scenes say each word. */
const { sceneCounts } = vi.hoisted(() => ({ sceneCounts: vi.fn(async () => new Map<number, number>()) }));
vi.mock('@app/services/study/sources', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/sources')>()),
  sceneCounts,
}));

import type { User } from '@app/models';
import { FSRS6_DEFAULT_WEIGHTS } from '@brigadasos/nadeshiko-shared/fsrs6';
import { FSRS7_DEFAULT_WEIGHTS } from '@brigadasos/nadeshiko-shared/fsrs7';
import type { ImportedCard, ImportedSettings } from '@brigadasos/nadeshiko-shared/studyImport';
import { studyDayOf, studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import { actOnCards, editCard, moveCard } from '@app/services/study/actions';
import { addCards, CARD_COLUMNS, type StudyCardRow } from '@app/services/study/cards';
import { deleteDeck } from '@app/services/study/deckChanges';
import { loadDecks } from '@app/services/study/decks';
import { beginApply, failImport, findImport } from '@app/services/study/import/batches';
import { applyImport } from '@app/services/study/import/bring';
import { undoImport } from '@app/services/study/import/undo';
import { loadRules, rebuildCards, saveReviews } from '@app/services/study/reviews';
import { loadStudySettings, updateStudySettings } from '@app/services/study/settings';
import { seedCoreFixtures } from '../../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../../helpers/setup';
import { DAY, knew, MINUTE, review, seedDeck } from '../../../helpers/studyFixtures';
import { BARE, bringIn, dice, lookupOf, manyWords, sendFile, storeWords, studiedCard } from './files';

setupTestSuite();

const ZONE = 'Asia/Tokyo';
const WORDS = manyWords(130);
const LOOKUP = lookupOf(WORDS);
const [FIRST, SECOND, THIRD] = WORDS as [(typeof WORDS)[0], (typeof WORDS)[0], (typeof WORDS)[0]];
const keyOf = (word: { id: number; kana: string }) => `${word.id}:${word.kana}:reading`;

let reader: User;
let other: User;
let now: number;
let file: ImportedCard[];

const dayOf = (at: number | Date) => studyDayOf(new Date(at).getTime(), ZONE, 4);
const cardsOf = (user: User): Promise<StudyCardRow[]> =>
  TestDataSource.query(`SELECT ${CARD_COLUMNS} FROM "StudyCard" c WHERE user_id = $1 ORDER BY id`, [user.id]);
const answersOf = (
  user: User,
): Promise<Array<{ card_id: string; rating: number; interval: number; reviewed_at: Date }>> =>
  TestDataSource.query('SELECT * FROM "StudyReview" WHERE user_id = $1 ORDER BY card_id, reviewed_at', [user.id]);
const settingsOf = (user: User) => loadStudySettings(TestDataSource, user.id);
/** Works these cards out again from all their answers. */
const rebuild = async (cards: StudyCardRow[]) =>
  rebuildCards(TestDataSource, reader.id, cards, await loadRules(TestDataSource, reader.id));
/** The names of the reader's decks, the last one made first, and of the one each word is in. */
const decksOf = async (user: User) => {
  const rows: Array<{ word_id: number; name: string | null }> = await TestDataSource.query(
    `SELECT c.word_id, d.name FROM "StudyCard" c LEFT JOIN "StudyDeck" d ON d.id = c.deck_id WHERE c.user_id = $1`,
    [user.id],
  );
  return {
    decks: (await loadDecks(TestDataSource, user.id)).map(({ name }) => name),
    of: new Map(rows.map((row) => [row.word_id, row.name])),
  };
};
const sourcesOf = (user: User): Promise<Array<{ source: string; word_ids: number[]; states: number[] }>> =>
  TestDataSource.query(
    `SELECT source, word_ids, states, observed_at, note_ids FROM "UserVocabularySource" WHERE user_id = $1 ORDER BY source`,
    [user.id],
  );
/** Everything an import can touch. */
const everythingOf = async (user: User) => ({
  cards: await cardsOf(user),
  answers: await answersOf(user),
  settings: await settingsOf(user),
  sources: await sourcesOf(user),
});
const study = (user: User, word: { id: number; kana: string }, rating: 1 | 3, at: number) =>
  saveReviews(TestDataSource, user.id, [review({ id: word.id, kana: [word.kana] }, rating, at)]);
/** Real answers: what a start over writes is not one. */
const answersIn = (cards: readonly ImportedCard[]) =>
  cards.reduce((sum, card) => sum + (card.reviews ?? []).filter(([, rating]) => rating > 0).length, 0);

beforeEach(async () => {
  ({ regular: reader, david: other } = (await seedCoreFixtures()).users);
  await storeWords(WORDS);
  now = Date.now();
  await updateStudySettings(TestDataSource, reader.id, { timeZone: ZONE });
  const roll = dice(7);
  file = WORDS.map((word) => studiedCard(word, roll, now, ZONE));
});

describe('looking at a file', () => {
  it('says what would come in, and brings nothing', async () => {
    await study(reader, FIRST, 3, now - MINUTE);
    const before = await everythingOf(reader);
    const [due, later] = [now - DAY, now + 9 * DAY];
    // The first is here already, and the sixth gets no card.
    sceneCounts.mockResolvedValueOnce(new Map([FIRST, SECOND, WORDS[4], WORDS[5]].map((word) => [word?.id ?? 0, 3])));

    const id = await sendFile(
      reader.id,
      [
        { word: FIRST.text, state: 'review', dueAt: due, days: 5, reviews: [[now - 6 * DAY, 3, 0, 5]], meaning: 'one' },
        { word: SECOND.text, state: 'review', dueAt: due, days: 5, reviews: [[now - 6 * DAY, 3, 0, 5]], note: 'two' },
        { word: THIRD.text, state: 'review', paused: true, dueAt: due, days: 5 },
        { word: WORDS[3]?.text ?? '', state: 'review', dueAt: later, days: 10 },
        { word: WORDS[4]?.text ?? '', state: 'new' },
        { word: WORDS[5]?.text ?? '', state: 'known' },
        { word: WORDS[6]?.text ?? '', state: 'ignored' },
        { word: 'ぽぽぽぽ', reading: 'ぽぽぽぽ', state: 'new' },
      ],
      LOOKUP,
    );

    const found = await findImport(TestDataSource, reader.id, id);
    expect(found).toMatchObject({ status: 'ready', cards: 8, received: 8, error: null });
    expect(found.found).toEqual({
      words: 4,
      merged: 1,
      reviews: 2,
      vocabulary: 2,
      paused: 1,
      // The first one has just been answered here, so it does not wait, whatever the file says.
      due: 1,
      pictures: 0,
      sounds: 0,
      bytes: 0,
      scenes: 2,
      notes: 1,
      back: 0,
      // Those of the words that get a card are not missing anywhere.
      texts: 1,
      unknown: 1,
      ambiguous: 0,
      examples: [{ word: 'ぽぽぽぽ', reading: 'ぽぽぽぽ', why: 'unknown' }],
    });
    expect(await everythingOf(reader)).toEqual(before);
  });

  it('counts the words that wait here already', async () => {
    await study(reader, FIRST, 3, now - 40 * DAY);
    await study(reader, SECOND, 3, now - 40 * DAY);

    const id = await sendFile(
      reader.id,
      [{ word: FIRST.text, state: 'review', dueAt: now + 9 * DAY, days: 10, reviews: [[now - DAY, 3, 0, 10]] }],
      LOOKUP,
    );

    expect((await findImport(TestDataSource, reader.id, id)).found).toMatchObject({ words: 0, merged: 1, due: 1 });
  });
});

describe('finding the words', () => {
  const keysAfter = async (cards: ImportedCard[], lookup = LOOKUP) => {
    const id = await sendFile(reader.id, cards, lookup);
    await bringIn(reader.id, id, lookup);
    return (await cardsOf(reader)).map((row) => `${row.word_id}:${row.reading}`);
  };

  it('goes by the spelling, and by the number only when both agree', async () => {
    const keys = await keysAfter([
      { word: FIRST.text, wordId: FIRST.id, state: 'new' },
      // A number of another word, as one that an app gave itself.
      { word: SECOND.text, wordId: THIRD.id, state: 'new' },
      { word: 'ぽぽぽぽ', wordId: WORDS[3]?.id, state: 'new' },
      // Written in a way that the dictionary does not list, but read as it says.
      { word: '其れ共', reading: WORDS[4]?.kana, wordId: WORDS[4]?.id, state: 'new' },
    ]);

    expect(keys).toEqual([
      `${FIRST.id}:${FIRST.kana}`,
      `${SECOND.id}:${SECOND.kana}`,
      `${WORDS[4]?.id}:${WORDS[4]?.kana}`,
    ]);
  });

  it('knows the words in wide letters', async () => {
    const wide = { id: 4_900_001, text: 'ＳＦ', kana: 'えすえふ' };
    await storeWords([wide]);

    expect(await keysAfter([{ word: 'ＳＦ', state: 'new' }], lookupOf([...WORDS, wide]))).toEqual([
      `${wide.id}:えすえふ`,
    ]);
  });

  it('follows what the reader said a text means', async () => {
    await TestDataSource.query(
      'INSERT INTO "UserVocabularyAlias" (user_id, raw, word_id) VALUES ($1, $2, $3), ($1, $4, NULL)',
      [reader.id, 'ぽぽぽぽ', THIRD.id, FIRST.text],
    );

    expect(
      await keysAfter([
        { word: 'ぽぽぽぽ', state: 'new' },
        { word: FIRST.text, state: 'new' },
      ]),
    ).toEqual([`${THIRD.id}:${THIRD.kana}`]);
  });

  it('keeps the card on which a word is written apart from the one on which it is read', async () => {
    const written = ({ id, kana }: typeof FIRST) => `${id}:${kana}:writing`;
    const id = await sendFile(
      reader.id,
      [
        { word: FIRST.text, state: 'new' },
        { word: FIRST.text, key: written(FIRST), state: 'learning', reviews: [[Date.now() - DAY, 3, 4000, 4]] },
        { word: SECOND.text, key: written(SECOND), state: 'learning', reviews: [[Date.now() - DAY, 3, 4000, 4]] },
      ],
      LOOKUP,
    );
    await bringIn(reader.id, id, LOOKUP);

    expect(
      await TestDataSource.query(
        `SELECT word_id, kind, reps FROM "StudyCard" WHERE user_id = $1 ORDER BY word_id, kind`,
        [reader.id],
      ),
    ).toEqual([
      { word_id: FIRST.id, kind: 0, reps: 0 },
      { word_id: FIRST.id, kind: 2, reps: 1 },
      { word_id: SECOND.id, kind: 2, reps: 1 },
    ]);
  });

  it('leaves out a word that could be two, unless the reading says which', async () => {
    const twin = { id: 4_900_000, text: FIRST.text, kana: 'ふたご' };
    await storeWords([twin]);
    const lookup = lookupOf([...WORDS, twin]);
    const id = await sendFile(reader.id, [{ word: FIRST.text, state: 'new' }], lookup);

    expect((await findImport(TestDataSource, reader.id, id)).found).toMatchObject({
      words: 0,
      ambiguous: 1,
      examples: [{ word: FIRST.text, reading: null, why: 'ambiguous' }],
    });
    expect(await keysAfter([{ word: FIRST.text, reading: 'フタゴ', state: 'new' }], lookup)).toEqual([
      `${twin.id}:ふたご`,
    ]);
  });
});

describe('bringing a collection in', () => {
  it('keeps every answer and every date, for one reader only', async () => {
    await study(other, FIRST, 3, now - 3 * DAY);
    const others = await everythingOf(other);

    const id = await sendFile(reader.id, file, LOOKUP);
    await bringIn(reader.id, id, LOOKUP);

    const done = await findImport(TestDataSource, reader.id, id);
    expect(done).toMatchObject({
      status: 'done',
      progress: 1,
      found: { words: 130, merged: 0, reviews: answersIn(file) },
    });
    const cards = await cardsOf(reader);
    expect(cards).toHaveLength(130);
    expect(cards.map((row) => dayOf(row.due_at))).toEqual(file.map((card) => dayOf(card.dueAt ?? 0)));
    expect(cards.map((row) => row.interval_days)).toEqual(file.map((card) => card.days));
    expect(cards.every((row) => row.added_from === 'anki' && row.suspended_at === null)).toBe(true);
    const answers = await answersOf(reader);
    expect(answers.map((row) => [row.reviewed_at.getTime(), row.rating, row.interval])).toEqual(
      file.flatMap((card) => (card.reviews ?? []).map(([at, rating, , interval]) => [at, rating, interval])),
    );
    expect(
      answers.every((row) => 'origin' in row && row.origin === 2 && 'batch_id' in row && Number(row.batch_id) === id),
    ).toBe(true);
    // As many failures as "Again" on a word that was already learned.
    expect(cards.map((row) => row.lapses)).toEqual(
      file.map((card) => (card.reviews ?? []).filter(([, rating]) => rating === 1).length),
    );
    expect(await everythingOf(other)).toEqual(others);
  });

  it('leaves cards that their history rebuilds exactly as they are', async () => {
    await bringIn(reader.id, await sendFile(reader.id, file, LOOKUP), LOOKUP);
    const before = await everythingOf(reader);

    await rebuild(before.cards);

    expect(await everythingOf(reader)).toEqual(before);
  });

  it('adds nothing the second time', async () => {
    await bringIn(reader.id, await sendFile(reader.id, file, LOOKUP), LOOKUP);
    const before = await everythingOf(reader);

    const again = await sendFile(reader.id, file, LOOKUP);
    expect((await findImport(TestDataSource, reader.id, again)).found).toMatchObject({
      words: 0,
      merged: 130,
      reviews: 0,
    });
    await bringIn(reader.id, again, LOOKUP);

    expect(await everythingOf(reader)).toEqual(before);
    await undoImport(TestDataSource, reader.id, again);
    expect(await everythingOf(reader)).toEqual(before);
  });

  it('adds only what happened since when the reader comes back with a newer file', async () => {
    await bringIn(reader.id, await sendFile(reader.id, file, LOOKUP), LOOKUP);
    const newer = file.map(
      (card, i): ImportedCard =>
        i % 3 === 0
          ? {
              ...card,
              dueAt: now + 40 * DAY,
              days: 40,
              reviews: [...(card.reviews ?? []), [now - MINUTE * i, 3, 3_000, 40]],
            }
          : card,
    );

    const id = await sendFile(reader.id, newer, LOOKUP);
    expect((await findImport(TestDataSource, reader.id, id)).found?.reviews).toBe(44);
    await bringIn(reader.id, id, LOOKUP);

    expect(await answersOf(reader)).toHaveLength(answersIn(newer));
    expect((await cardsOf(reader)).map((row) => dayOf(row.due_at))).toEqual(
      newer.map((card) => dayOf(card.dueAt ?? 0)),
    );
  });

  it('keeps paused cards paused, texts and the order of the new ones', async () => {
    const cards: ImportedCard[] = [
      ...WORDS.slice(3).map((word): ImportedCard => ({ word: word.text, reading: word.kana, state: 'new' })),
      { word: SECOND.text, state: 'review', paused: true, dueAt: now + DAY, days: 9, meaning: 'mine', note: 'a note' },
      // One card of the note is paused and the other is not.
      { word: FIRST.text, state: 'review', paused: true, dueAt: now + DAY, days: 9 },
      { word: FIRST.text, state: 'new' },
    ];

    await bringIn(reader.id, await sendFile(reader.id, cards, LOOKUP), LOOKUP);

    const rows = new Map((await cardsOf(reader)).map((row) => [row.word_id, row]));
    expect(rows.get(SECOND.id)).toMatchObject({ meaning: 'mine', note: 'a note', state: 2, interval_days: 9 });
    expect(rows.get(SECOND.id)?.suspended_at).not.toBeNull();
    expect(rows.get(FIRST.id)?.suspended_at).toBeNull();
    const queue: Array<{ word_id: number }> = await TestDataSource.query(
      'SELECT word_id FROM "StudyCard" WHERE user_id = $1 AND state = 0 ORDER BY created_at, id',
      [reader.id],
    );
    expect(queue.map((row) => row.word_id)).toEqual(WORDS.slice(3).map((word) => word.id));
  });

  it('brings words with no dates from our own rules, as jpdb gives them', async () => {
    const bare = file.map(
      ({ word, reading, reviews }): ImportedCard => ({
        word,
        reading,
        state: 'review',
        reviews: (reviews ?? []).map(([at, rating]) => [at, rating, 0, 0]),
      }),
    );

    await bringIn(reader.id, await sendFile(reader.id, bare, LOOKUP, { source: 'jpdb' }), LOOKUP);

    const cards = await cardsOf(reader);
    expect(await answersOf(reader)).toHaveLength(answersIn(file));
    expect(cards.every((row) => row.state > 0 && row.added_from === 'import')).toBe(true);
    const before = await everythingOf(reader);
    await rebuild(before.cards);
    expect(await everythingOf(reader)).toEqual(before);
  });
});

describe('a reader who already studied here', () => {
  it('keeps their own dates, and gets the ones of the file where it knows better', async () => {
    // Studied after the file and before its last answer.
    const last = file[1]?.reviews?.at(-1)?.[0] ?? 0;
    await study(reader, FIRST, 3, now - MINUTE);
    await study(reader, SECOND, 3, last - DAY);
    const [mine] = await cardsOf(reader);

    await bringIn(reader.id, await sendFile(reader.id, file, LOOKUP), LOOKUP);

    const cards = await cardsOf(reader);
    expect(cards).toHaveLength(130);
    expect(cards[0]?.due_at).toEqual(mine?.due_at);
    expect(cards[0]?.reps).toBe((file[0]?.reviews?.length ?? 0) + 1);
    expect(dayOf(cards[1]?.due_at ?? 0)).toBe(dayOf(file[1]?.dueAt ?? 0));
    expect(await answersOf(reader)).toHaveLength(answersIn(file) + 2);
    // And all of them are what their history says, answers of here and of there together.
    const joined = await everythingOf(reader);
    await rebuild(cards);
    expect(await everythingOf(reader)).toEqual(joined);
  });

  it('leaves a date that the history does not say: one put off, or counted on another clock', async () => {
    // Seen at five in the morning in Tokyo, which is still the day before in Bogotá.
    const five = studyDayStart(dayOf(now) - 1, ZONE, 5);
    await study(reader, FIRST, 3, five - 20 * MINUTE);
    await study(reader, FIRST, 3, five);
    await study(reader, SECOND, 1, now - 20 * MINUTE);
    await updateStudySettings(TestDataSource, reader.id, { timeZone: 'America/Bogota' });
    await actOnCards(TestDataSource, reader.id, 'later', [keyOf(SECOND)]);
    const before = await everythingOf(reader);
    const older = [FIRST, SECOND].map(
      (word): ImportedCard => ({
        word: word.text,
        state: 'review',
        dueAt: now - 200 * DAY,
        days: 80,
        reviews: [
          [now - 300 * DAY, 3, 0, 20],
          [now - 280 * DAY, 3, 0, 80],
        ],
      }),
    );

    const id = await sendFile(reader.id, older, LOOKUP);
    await bringIn(reader.id, id, LOOKUP);

    const cards = await cardsOf(reader);
    expect(cards.map((row) => row.due_at)).toEqual(before.cards.map((row) => row.due_at));
    expect(cards.map((row) => row.reps)).toEqual([4, 3]);

    await undoImport(TestDataSource, reader.id, id);
    expect(await everythingOf(reader)).toEqual(before);
  });

  it('keeps their texts, their pause and the cards that they took out of a deck', async () => {
    const { deck: deckId } = await seedDeck(reader.id, []);
    const answers = [FIRST, SECOND].map(({ id, kana }) => review({ id, kana: [kana] }, 3, now - MINUTE, { deckId }));
    await saveReviews(TestDataSource, reader.id, answers);
    await TestDataSource.query('UPDATE "StudyCard" SET meaning = $2 WHERE user_id = $1 AND word_id = $3', [
      reader.id,
      'my own',
      FIRST.id,
    ]);
    await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(FIRST)]);
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(SECOND)]);
    const [, out] = await cardsOf(reader);

    const texts = { meaning: 'from the file', note: 'also from it' };
    const quiet = { state: 'new', ...texts, own: { picture: ['a.jpg', 1_000] } } satisfies Partial<ImportedCard>;
    const send = () =>
      sendFile(
        reader.id,
        [
          { word: FIRST.text, ...quiet },
          { word: SECOND.text, ...quiet },
        ],
        LOOKUP,
      );
    const id = await send();
    const foundBy = async (one: number) => (await findImport(TestDataSource, reader.id, one)).found;
    expect(await foundBy(id)).toMatchObject({ words: 0, back: 0, merged: 1, texts: 1, pictures: 1 });
    await bringIn(reader.id, id, LOOKUP);

    const cards = await cardsOf(reader);
    expect(cards[0]).toMatchObject({ meaning: 'my own', note: 'also from it' });
    expect(cards[0]?.suspended_at).not.toBeNull();
    expect(cards[1]?.removed_at).not.toBeNull();
    expect(cards[1]).toEqual(out);
    // The same file has nothing more for them.
    expect(await foundBy(await send())).toMatchObject({ words: 0, merged: 1, texts: 0 });
  });

  it('brings back the words of a deck that is gone, with the progress they had and what the file says now', async () => {
    const four = WORDS.slice(0, 4);
    const theirs = (texts: Pick<ImportedCard, 'meaning' | 'note'>): ImportedCard[] =>
      four.map((word) => ({ word: word.text, state: 'new', deck: 'Theirs', ...texts }));
    const first = await sendFile(reader.id, theirs({ meaning: 'by mistake', note: 'old' }), LOOKUP);
    await bringIn(reader.id, first, LOOKUP);
    await study(reader, FIRST, 3, now - 8 * DAY);
    await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(SECOND)]);
    await editCard(TestDataSource, reader.id, keyOf(THIRD), { meaning: 'my own' });
    const [deck] = await loadDecks(TestDataSource, reader.id);
    await deleteDeck(TestDataSource, reader.id, deck?.id ?? 0, { moveTo: null, lose: false });
    const before = await everythingOf(reader);
    expect(before.cards.every((card) => card.removed_at !== null)).toBe(true);
    sceneCounts.mockResolvedValueOnce(new Map([FIRST, SECOND].map((word) => [word.id, 3])));

    const id = await sendFile(reader.id, theirs({ meaning: 'as it is' }), LOOKUP);
    expect((await findImport(TestDataSource, reader.id, id)).found).toMatchObject({
      // The note is the one of the card that they have written on.
      ...{ words: 3, back: 1, merged: 0, reviews: 0, due: 1, paused: 1, scenes: 1, notes: 1, texts: 0 },
    });
    await bringIn(reader.id, id, LOOKUP);
    const [studied, paused] = before.cards;
    const card = { removed_at: null, state: 0, suspended_at: null, meaning: 'as it is', note: null };
    expect(await cardsOf(reader)).toMatchObject([
      { ...card, state: studied?.state, reps: 1, due_at: studied?.due_at },
      { ...card, suspended_at: paused?.suspended_at },
      // One that they have written on is theirs.
      { ...card, meaning: 'my own', note: 'old' },
      card,
    ]);
    expect(await decksOf(reader)).toEqual({
      decks: ['Theirs'],
      of: new Map(four.map((word) => [word.id, 'Theirs'])),
    });
    expect(await answersOf(reader)).toEqual(before.answers);

    await undoImport(TestDataSource, reader.id, id);
    expect(await everythingOf(reader)).toEqual(before);
  });

  it('says all that a word means in a deck that has it more than once', async () => {
    await study(reader, FIRST, 3, now - MINUTE);
    const before = await everythingOf(reader);
    const saying = ({ text }: { text: string }): ImportedCard[] => [
      { word: text, state: 'new', meaning: 'to hear', note: 'of sounds' },
      { word: text, state: 'new', meaning: 'to ask; to hear', note: 'of people\nof sounds' },
      // There is no room for this one.
      { word: text, state: 'new', meaning: 'x'.repeat(490) },
      { word: text, state: 'new', meaning: 'to listen' },
    ];

    const id = await sendFile(reader.id, [...saying(FIRST), ...saying(SECOND)], LOOKUP);
    expect((await findImport(TestDataSource, reader.id, id)).found).toMatchObject({ words: 1, merged: 1, texts: 2 });
    await bringIn(reader.id, id, LOOKUP);
    const texts = { meaning: 'to hear; to ask; to listen', note: 'of sounds\nof people' };
    expect(await cardsOf(reader)).toMatchObject([texts, texts]);

    await undoImport(TestDataSource, reader.id, id);
    expect(await everythingOf(reader)).toEqual(before);
  });

  it('follows a card that was moved to the right word after an earlier import, and not a new one of the old word', async () => {
    await bringIn(reader.id, await sendFile(reader.id, file.slice(0, 1), LOOKUP), LOOKUP);
    const moved = { id: 4_800_000, text: '別語', kana: 'べつご' };
    await storeWords([moved]);
    await moveCard(TestDataSource, reader.id, keyOf(FIRST), { wordId: moved.id, reading: moved.kana });
    await study(reader, FIRST, 3, now - 2 * MINUTE);
    const [, own] = await cardsOf(reader);
    const newer: ImportedCard = {
      ...(file[0] as ImportedCard),
      dueAt: now + 50 * DAY,
      reviews: [...(file[0]?.reviews ?? []), [now - MINUTE, 3, 0, 50]],
    };

    await bringIn(reader.id, await sendFile(reader.id, [newer], LOOKUP), LOOKUP);

    const cards = await cardsOf(reader);
    expect(cards).toMatchObject([{ word_id: moved.id, interval_days: 50 }, { word_id: FIRST.id }]);
    expect(cards[1]).toEqual(own);
    expect(await answersOf(reader)).toHaveLength(answersIn([newer]) + 1);
  });

  it('takes the other cards of a word along when it was moved, also one with its first answer since', async () => {
    const [studied] = file as [ImportedCard];
    const unseen: ImportedCard = { word: FIRST.text, state: 'new' };
    await bringIn(reader.id, await sendFile(reader.id, [unseen, studied], LOOKUP), LOOKUP);
    const moved = { id: 4_800_000, text: '別語', kana: 'べつご' };
    await storeWords([moved]);
    await moveCard(TestDataSource, reader.id, keyOf(FIRST), { wordId: moved.id, reading: moved.kana });
    const before = await everythingOf(reader);

    await bringIn(reader.id, await sendFile(reader.id, [unseen, studied], LOOKUP), LOOKUP);
    expect((await everythingOf(reader)).cards).toEqual(before.cards);

    const seen: ImportedCard = { ...unseen, state: 'review', dueAt: now + 3 * DAY, reviews: [[now - MINUTE, 3, 0, 3]] };
    await bringIn(reader.id, await sendFile(reader.id, [seen, studied], LOOKUP), LOOKUP);
    expect(await cardsOf(reader)).toMatchObject([{ word_id: moved.id, interval_days: 3 }]);
    expect(await answersOf(reader)).toHaveLength(answersIn([seen, studied]));
  });

  it('leaves alone the answers of a card that are on two cards here', async () => {
    await bringIn(reader.id, await sendFile(reader.id, file.slice(0, 1), LOOKUP), LOOKUP);
    await study(reader, SECOND, 3, now - 500 * DAY);
    const [last] = (await answersOf(reader))
      .filter((answer) => answer.rating > 0)
      .toReversed()
      .slice(1);
    await TestDataSource.query(
      `UPDATE "StudyReview" SET card_id = (SELECT id FROM "StudyCard" WHERE user_id = $1 AND word_id = $2)
        WHERE user_id = $1 AND reviewed_at = $3`,
      [reader.id, SECOND.id, last?.reviewed_at],
    );
    await rebuild(await cardsOf(reader));
    const before = await everythingOf(reader);

    const id = await sendFile(reader.id, file.slice(0, 1), LOOKUP);
    expect((await findImport(TestDataSource, reader.id, id)).found).toMatchObject({ merged: 1, reviews: 0 });
    await bringIn(reader.id, id, LOOKUP);

    const after = await everythingOf(reader);
    expect(after.cards).toEqual(before.cards);
    expect(after.answers).toEqual(before.answers);
  });
});

describe('the decks of the cards', () => {
  const bring = async (cards: ImportedCard[], start: Parameters<typeof sendFile>[3] = {}) => {
    const id = await sendFile(reader.id, cards, LOOKUP, start);
    await bringIn(reader.id, id, LOOKUP);
    return id;
  };

  it('are the ones they had there, or one with the name that the reader or the app gives', async () => {
    const [a, b, c, d] = file as [ImportedCard, ImportedCard, ImportedCard, ImportedCard];
    await bring([{ ...a, deck: 'Core' }, { ...b, deck: 'Mining' }, c], { deck: 'The rest' });
    await bring([d], { source: 'jpdb' });
    const { decks, of } = await decksOf(reader);
    expect(decks.toSorted()).toEqual(['Core', 'Mining', 'The rest', 'jpdb']);
    expect(WORDS.slice(0, 4).map(({ id }) => of.get(id))).toEqual(['Core', 'Mining', 'The rest', 'jpdb']);
  });

  it('are the ones that are here already, and the dates go by what each one remembers', async () => {
    await seedDeck(reader.id, [], { name: 'Core', settings: { retention: 0.75 } });
    await bring(file.slice(0, 20).map((card) => ({ ...card, deck: 'Core' })));
    const cards = await cardsOf(reader);
    expect((await decksOf(reader)).decks).toEqual(['Core']);
    await rebuild(cards);
    expect(await cardsOf(reader)).toEqual(cards);
  });

  it('do not change for the cards that the reader has here', async () => {
    const { id, kana } = FIRST;
    const { deck: deckId } = await seedDeck(reader.id, [], { name: 'Mine' });
    await saveReviews(TestDataSource, reader.id, [knew({ id, kana: [kana] }, now - DAY, { deckId })]);
    await bring(file.slice(0, 2));
    const { of } = await decksOf(reader);
    expect(WORDS.slice(0, 2).map((word) => of.get(word.id))).toEqual(['Mine', 'Anki']);
  });

  it('go away with the import that made them, unless the reader has put something in them', async () => {
    await undoImport(TestDataSource, reader.id, await bring(file.slice(0, 2)));
    expect((await decksOf(reader)).decks).toEqual([]);

    const id = await bring(file.slice(0, 2));
    const deckId = (await loadDecks(TestDataSource, reader.id))[0]?.id;
    const word = WORDS[5] as typeof FIRST;
    await addCards(TestDataSource, reader.id, [{ wordId: word.id, reading: word.kana, origin: 'word', deckId }]);
    await undoImport(TestDataSource, reader.id, id);
    expect((await decksOf(reader)).decks).toEqual(['Anki']);
  });
});

describe('an import that is cut off', () => {
  it('goes on where it was, and ends as if nothing had happened', async () => {
    await updateStudySettings(TestDataSource, other.id, { timeZone: ZONE });
    await bringIn(other.id, await sendFile(other.id, file, LOOKUP), LOOKUP);
    const id = await sendFile(reader.id, file, LOOKUP);
    await beginApply(TestDataSource, reader.id, id, BARE);
    const transaction = TestDataSource.transaction.bind(TestDataSource);
    const cut = vi.spyOn(TestDataSource, 'transaction');
    let calls = 0;
    cut.mockImplementation((async (run: (db: unknown) => Promise<unknown>) => {
      calls += 1;
      // The settings and one lot of cards go in. The second lot dies after writing everything.
      return transaction(async (db) => {
        const result = await run(db);
        if (calls === 3) throw new Error('the process died');
        return result;
      });
    }) as never);

    await expect(applyImport(TestDataSource, String(id), LOOKUP)).rejects.toThrow('the process died');
    cut.mockRestore();
    expect(await cardsOf(reader)).toHaveLength(100);
    await failImport(TestDataSource, id);
    const half = await findImport(TestDataSource, reader.id, id);
    expect(half).toMatchObject({ status: 'failed', error: 'failed', received: 130 });
    expect(half.progress).toBeCloseTo(100 / 130);
    await bringIn(reader.id, id, LOOKUP);

    expect((await findImport(TestDataSource, reader.id, id)).status).toBe('done');
    const bare = ({ id: _id, deck_id: _deck, ...row }: StudyCardRow) => row;
    expect((await cardsOf(reader)).map(bare)).toEqual((await cardsOf(other)).map(bare));
    expect(await answersOf(reader)).toHaveLength(answersIn(file));
  });

  it('leaves its turn to another reader and goes on afterwards', async () => {
    const id = await sendFile(reader.id, file, LOOKUP);
    await beginApply(TestDataSource, reader.id, id, BARE);

    expect(await applyImport(TestDataSource, String(id), LOOKUP, 0)).toEqual({ userId: reader.id, ended: false });
    expect(await cardsOf(reader)).toEqual([]);
    expect(await applyImport(TestDataSource, String(id), LOOKUP)).toEqual({ userId: reader.id, ended: true });
    expect(await cardsOf(reader)).toHaveLength(130);
  });

  it('does nothing twice when two jobs work on it', async () => {
    const id = await sendFile(reader.id, file, LOOKUP);
    await beginApply(TestDataSource, reader.id, id, BARE);

    await applyImport(TestDataSource, String(id), LOOKUP);
    const before = await everythingOf(reader);

    expect(await applyImport(TestDataSource, String(id), LOOKUP)).toBeNull();
    expect(await everythingOf(reader)).toEqual(before);
  });
});

describe('the settings of the other app', () => {
  const settings = { retention: 0.85, newPerDay: 25, dayStartHour: 2, learningSteps: [1, 10] };

  it('come only when the reader wants them', async () => {
    const id = await sendFile(reader.id, file.slice(0, 3), LOOKUP, { settings });
    await bringIn(reader.id, id, LOOKUP);
    expect(await settingsOf(reader)).toMatchObject({ retention: 0.9, newPerDay: 10, dayStartHour: 4 });

    await bringIn(reader.id, await sendFile(reader.id, file.slice(0, 3), LOOKUP, { settings }), LOOKUP, {
      settings: true,
    });
    expect(await settingsOf(reader)).toMatchObject({
      retention: 0.85,
      newPerDay: 25,
      dayStartHour: 2,
      timeZone: ZONE,
      options: { learningSteps: [1, 10], relearningSteps: [10] },
    });
  });

  const bringSettingsOf = async (settings: ImportedSettings) => {
    const id = await sendFile(reader.id, file.slice(0, 3), LOOKUP, { settings });
    await bringIn(reader.id, id, LOOKUP, { settings: true });
    return settingsOf(reader);
  };

  it('leave the reader on the FSRS that their Anki had, with its weights', async () => {
    const older = [...FSRS6_DEFAULT_WEIGHTS.slice(0, 20), 0.2];
    const newer = FSRS7_DEFAULT_WEIGHTS.map((weight, i) => (i === 2 ? 5 : weight));
    const six = { weights: older, weightsFrom: 'import', options: { fsrs: 6 } };
    expect(await bringSettingsOf({ fsrs: 6, weights: older })).toMatchObject(six);
    // What there was for the other one is theirs when they go back to it.
    const seven = { weights: newer, weightsFrom: 'import', options: { fsrs: 7 }, kept: { 6: { weights: older } } };
    expect(await bringSettingsOf({ fsrs: 7, weights: newer })).toMatchObject(seven);
    // That Anki had not worked any out for its deck.
    expect(await bringSettingsOf({ fsrs: 6 })).toMatchObject(six);
  });

  it('say nothing of the FSRS when the other app had none', async () => {
    expect(await bringSettingsOf({ retention: 0.85 })).toMatchObject({ retention: 0.85, options: { fsrs: 7 } });
  });

  it('are counted on the clock of a reader who had none', async () => {
    const id = await sendFile(other.id, file, LOOKUP, { timeZone: ZONE });
    await bringIn(other.id, id, LOOKUP);

    expect(await settingsOf(other)).toMatchObject({ started: true, timeZone: ZONE, newPerDay: 10 });
    expect((await cardsOf(other)).map((row) => dayOf(row.due_at))).toEqual(file.map((card) => dayOf(card.dueAt ?? 0)));
  });
});
