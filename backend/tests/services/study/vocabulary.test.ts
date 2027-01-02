import { beforeEach, describe, expect, it } from 'vitest';
import type { User } from '@app/models';
import { actOnCards } from '@app/services/study/actions';
import { listCards } from '@app/services/study/browse';
import { addCards } from '@app/services/study/cards';
import { createDeck, deleteDeck } from '@app/services/study/deckChanges';
import { saveReviews } from '@app/services/study/reviews';
import { updateStudySettings } from '@app/services/study/settings';
import {
  deletedDeckKnownWords,
  forgetAllDeletedDecksKnown,
  forgetDeletedDeckKnown,
  leechesOf,
  syncStudyVocabulary,
} from '@app/services/study/vocabulary';
import {
  loadUserDetailedVocabulary,
  replaceSourceVocabulary,
  setManualMark,
} from '@app/services/vocabulary/repository';
import { VOCAB_STATE } from '@app/services/vocabulary/types';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { DAY, EVERY_CARD, failed, KAO, keyOf, knew, NOMU, seedWords, TABERU } from '../../helpers/studyFixtures';

setupTestSuite();

let reader: User;
let now: number;

/** Makes the card of a word one that is known. */
const firm = (word: typeof TABERU) =>
  TestDataSource.query(`UPDATE "StudyCard" SET interval_days = 30 WHERE word_id = $1`, [word.id]);
const sync = () => syncStudyVocabulary(TestDataSource, reader.id);
const revision = async () =>
  (await TestDataSource.query(`SELECT vocabulary_revision AS r FROM "User" WHERE id = $1`, [reader.id]))[0].r;
const stored = async () => {
  const rows = await TestDataSource.query(
    `SELECT word_ids, states FROM "UserVocabularySource" WHERE user_id = $1 AND source = 'nadeshiko'`,
    [reader.id],
  );
  return rows[0] && Object.fromEntries(rows[0].word_ids.map((id: number, i: number) => [id, rows[0].states[i]]));
};

beforeEach(async () => {
  reader = (await seedCoreFixtures()).users.regular;
  await seedWords([TABERU, NOMU, KAO]);
  now = Date.now();
});

describe('the vocabulary profile', () => {
  it('gets each word as new, young, suspended or mature', async () => {
    await addCards(TestDataSource, reader.id, [{ wordId: KAO.id, reading: 'かお', origin: 'word' }]);
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, now), knew(NOMU, now)]);
    await TestDataSource.query(`UPDATE "StudyCard" SET interval_days = 21 WHERE word_id = $1`, [NOMU.id]);

    expect(await sync()).toMatchObject({
      knownIds: [NOMU.id],
      matureCount: 1,
      youngCount: 1,
      learningCount: 0,
      newCount: 1,
    });
    expect(await stored()).toEqual({ [KAO.id]: 5, [TABERU.id]: 6, [NOMU.id]: 1 });

    // Suspending a mature card moves it to Suspended and excludes it from knownIds.
    await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(NOMU)]);
    expect(await sync()).toMatchObject({ knownIds: [], matureCount: 0, suspendedCount: 1 });
    expect(await stored()).toEqual({ [KAO.id]: 5, [TABERU.id]: 6, [NOMU.id]: 7 });
  });

  it('is not written again while no word changes state, so searches keep their results', async () => {
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, now - DAY)]);
    await sync();
    const before = await revision();

    await saveReviews(TestDataSource, reader.id, [knew(TABERU, now)]);

    expect(await sync()).toBeNull();
    expect(await revision()).toBe(before);
  });

  it('counts a word as being learned again once it is failed', async () => {
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, now - 30 * DAY)]);
    await TestDataSource.query(`UPDATE "StudyCard" SET interval_days = 25`);
    await sync();
    expect(await stored()).toEqual({ [TABERU.id]: 1 });

    await saveReviews(TestDataSource, reader.id, [failed(TABERU, now)]);
    await sync();

    expect(await stored()).toEqual({ [TABERU.id]: 2 });
  });

  it('goes by the card a word is read on, not by the one to write it', async () => {
    const written = (word: typeof TABERU) => ({ key: keyOf(word).replace('reading', 'writing') });
    await saveReviews(TestDataSource, reader.id, [
      knew(TABERU, now),
      knew(TABERU, now, written(TABERU)),
      knew(NOMU, now, written(NOMU)),
    ]);
    await TestDataSource.query(`UPDATE "StudyCard" SET interval_days = 25 WHERE kind = 2`);

    await sync();

    expect(await stored()).toEqual({ [TABERU.id]: 6 });
  });

  it('forgets a removed word, and the whole source with the last one', async () => {
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, now), knew(NOMU, now)]);
    await sync();

    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(TABERU)]);
    await sync();
    expect(await stored()).toEqual({ [NOMU.id]: 6 });

    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(NOMU)]);
    expect(await sync()).toMatchObject({ learningCount: 0 });
    expect(await stored()).toBeUndefined();
    expect(await sync()).toBeNull();
  });

  it('keeps as known a removed word that was learned well enough', async () => {
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, now), knew(NOMU, now)]);
    await firm(TABERU);
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(TABERU), keyOf(NOMU)]);

    expect(await sync()).toMatchObject({ knownIds: [TABERU.id], learningCount: 0 });
  });
});

describe('the leeches', () => {
  const failedTimes = (word: typeof TABERU, lapses: number) =>
    TestDataSource.query(`UPDATE "StudyCard" SET lapses = $2 WHERE word_id = $1`, [word.id, lapses]);
  const slipAt = (slipAt: number) => updateStudySettings(TestDataSource, reader.id, { options: { slipAt } });
  const leeches = async () => Object.fromEntries(await leechesOf(TestDataSource, reader.id));
  const inProfile = async () =>
    [...(await loadUserDetailedVocabulary(TestDataSource, reader.id))].flatMap(([id, { isLeech, lapses }]) =>
      isLeech ? [[id, lapses]] : [],
    );

  beforeEach(async () => {
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, now), knew(NOMU, now), knew(KAO, now)]);
    await sync();
    await failedTimes(TABERU, 4);
    await failedTimes(NOMU, 7);
  });

  it('are the words failed as many times as the reader chose, without the profile being written', async () => {
    const before = await revision();
    expect(await leeches()).toEqual({ [NOMU.id]: 7 });
    expect(await inProfile()).toEqual([[NOMU.id, 7]]);

    await slipAt(4);
    expect(await leeches()).toEqual({ [TABERU.id]: 4, [NOMU.id]: 7 });
    expect((await inProfile()).toSorted()).toEqual(
      [
        [TABERU.id, 4],
        [NOMU.id, 7],
      ].toSorted(),
    );
    await slipAt(8);
    expect(await inProfile()).toEqual([]);
    // Without help they are still listed, by the usual number, as among the cards.
    await slipAt(0);
    expect(await leeches()).toEqual({ [NOMU.id]: 7 });
    expect(await sync()).toBeNull();
    expect(await revision()).toBe(before);
  });

  it('are the same ones that the cards list', async () => {
    await slipAt(3);
    await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(NOMU)]);
    await actOnCards(TestDataSource, reader.id, 'known', [keyOf(TABERU)]);
    const { cards } = await listCards(TestDataSource, reader.id, { ...EVERY_CARD, mark: 'slipping' }, 1, 'en');

    expect(cards.map(({ key }) => key)).toEqual([keyOf(NOMU)]);
    expect(await leeches()).toEqual({ [NOMU.id]: 7 });
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(NOMU)]);
    expect(await leeches()).toEqual({});
  });
});

describe('a word the reader says they do not know', () => {
  const mark = (word: typeof TABERU, state: 'KNOWN' | 'IGNORED' | 'UNKNOWN' | null) =>
    setManualMark(TestDataSource, reader.id, word.id, state && VOCAB_STATE[state]);
  const marks = () =>
    TestDataSource.query(`SELECT word_id, state FROM "UserVocabularyMark" WHERE user_id = $1`, [reader.id]);
  const inAnki = (word: typeof TABERU, state: number) =>
    replaceSourceVocabulary(TestDataSource, reader.id, 'anki', [word.id], [state as 1], [Date.now() + DAY]);

  it('is only no longer known or ignored, with nothing written down, when nothing else has it so', async () => {
    await mark(TABERU, 'KNOWN');
    await mark(NOMU, 'IGNORED');

    expect(await mark(TABERU, 'UNKNOWN')).toMatchObject({ knownIds: [], ignoredIds: [NOMU.id] });
    expect(await mark(NOMU, 'UNKNOWN')).toMatchObject({ knownIds: [], ignoredIds: [] });
    expect(await marks()).toEqual([]);
  });

  it('is studied in the app that has it as known, whatever that app says later', async () => {
    await inAnki(TABERU, VOCAB_STATE.KNOWN);

    expect(await mark(TABERU, 'UNKNOWN')).toMatchObject({ knownIds: [], learningCount: 1 });
    expect(await marks()).toEqual([{ word_id: TABERU.id, state: VOCAB_STATE.UNKNOWN }]);
    expect(await inAnki(TABERU, VOCAB_STATE.KNOWN)).toMatchObject({ knownIds: [], learningCount: 1 });

    expect(await mark(TABERU, 'KNOWN')).toMatchObject({ knownIds: [TABERU.id], learningCount: 0 });
  });

  it('comes up now, and is known again by how it goes from there', async () => {
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, now - DAY)]);
    await firm(TABERU);
    await TestDataSource.query(`UPDATE "StudyCard" SET due_at = now() + interval '30 days'`);
    expect(await sync()).toMatchObject({ knownIds: [TABERU.id] });
    // Their Anki has it as known too, and goes on saying so.
    await inAnki(TABERU, VOCAB_STATE.KNOWN);

    expect(await mark(TABERU, 'UNKNOWN')).toMatchObject({ knownIds: [], learningCount: 1 });
    const [card] = await TestDataSource.query(`SELECT due_at <= now() AS due, interval_days, state FROM "StudyCard"`);
    expect(card).toEqual({ due: true, interval_days: 30, state: 2 });

    await saveReviews(TestDataSource, reader.id, [knew(TABERU, Date.now() + 1000)]);
    await firm(TABERU);
    expect(await sync()).toMatchObject({ knownIds: [TABERU.id], learningCount: 0 });
  });

  it('is nothing at all when its card was removed', async () => {
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, now - DAY)]);
    await firm(TABERU);
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(TABERU)]);
    expect(await sync()).toMatchObject({ knownIds: [TABERU.id] });

    expect(await mark(TABERU, 'UNKNOWN')).toMatchObject({ knownIds: [], learningCount: 0 });
    expect(await stored()).toBeUndefined();
  });
});

describe('words kept from deleted decks', () => {
  it('lists each deleted deck with kept mature words and forgets them individually or all at once', async () => {
    const deckA = await createDeck(TestDataSource, reader.id, { name: 'Core 2k', settings: {}, sources: [] });
    const deckB = await createDeck(TestDataSource, reader.id, { name: 'Anime Deck', settings: {}, sources: [] });
    const liveDeck = await createDeck(TestDataSource, reader.id, { name: 'Active Deck', settings: {}, sources: [] });

    await addCards(TestDataSource, reader.id, [
      { wordId: TABERU.id, reading: 'たべる', origin: 'word', deckId: deckA },
    ]);
    await addCards(TestDataSource, reader.id, [{ wordId: NOMU.id, reading: 'のむ', origin: 'word', deckId: deckB }]);
    await addCards(TestDataSource, reader.id, [{ wordId: KAO.id, reading: 'かお', origin: 'word', deckId: liveDeck }]);
    await saveReviews(TestDataSource, reader.id, [
      knew(TABERU, now - DAY),
      knew(NOMU, now - DAY),
      knew(KAO, now - DAY),
    ]);
    await firm(TABERU);
    await firm(NOMU);
    await firm(KAO);

    await deleteDeck(TestDataSource, reader.id, deckA, { moveTo: null, lose: true });
    await deleteDeck(TestDataSource, reader.id, deckB, { moveTo: null, lose: true });
    await sync();

    const listed = await deletedDeckKnownWords(TestDataSource, reader.id);
    expect(listed.map((d) => ({ id: d.id, name: d.name, words: d.words }))).toEqual([
      { id: deckB, name: 'Anime Deck', words: 1 },
      { id: deckA, name: 'Core 2k', words: 1 },
    ]);

    // Forgetting deckA removes TABERU from knownIds while keeping NOMU (deckB) and KAO (liveDeck).
    const forgotA = await forgetDeletedDeckKnown(TestDataSource, reader.id, deckA);
    expect(forgotA.found).toBe(true);
    expect(forgotA.merged?.knownIds.sort((a, b) => a - b)).toEqual([NOMU.id, KAO.id].sort((a, b) => a - b));
    expect((await deletedDeckKnownWords(TestDataSource, reader.id)).map((d) => d.id)).toEqual([deckB]);

    // Forgetting an active deck returns found: false.
    expect((await forgetDeletedDeckKnown(TestDataSource, reader.id, liveDeck)).found).toBe(false);

    // Forgetting all deleted decks clears deckB while leaving liveDeck untouched.
    await forgetAllDeletedDecksKnown(TestDataSource, reader.id);
    expect(await sync()).toMatchObject({ knownIds: [KAO.id] });
    expect(await deletedDeckKnownWords(TestDataSource, reader.id)).toEqual([]);
  });
});
