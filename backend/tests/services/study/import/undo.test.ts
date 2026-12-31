import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import { usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import type { ImportedCard, ImportedReview } from '@brigadasos/nadeshiko-shared/studyImport';
import { studyDayOf } from '@brigadasos/nadeshiko-shared/studyDay';
import { actOnCards, editCard } from '@app/services/study/actions';
import { deleteDeck, restoreDeck } from '@app/services/study/deckChanges';
import { loadDecks } from '@app/services/study/decks';
import { exportStudyPage } from '@app/services/study/export';
import { beginApply, findImport } from '@app/services/study/import/batches';
import { applyImport } from '@app/services/study/import/bring';
import { undoImport } from '@app/services/study/import/undo';
import { saveReviews, undoReview } from '@app/services/study/reviews';
import { loadStudySettings, type StudySettingsPatch, updateStudySettings } from '@app/services/study/settings';
import { replaceSourceVocabulary } from '@app/services/vocabulary/repository';
import { VOCAB_STATE } from '@app/services/vocabulary/types';
import { seedCoreFixtures } from '../../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../../helpers/setup';
import { DAY, MINUTE, review, seedDeck, seedTitle } from '../../../helpers/studyFixtures';
import { BARE, bringIn, dice, everythingOf, lookupOf, manyWords, sendFile, storeWords, studiedCard } from './files';

setupTestSuite();

const ZONE = 'America/Bogota';
const WORDS = manyWords(130);
const LOOKUP = lookupOf(WORDS);
const [FIRST, SECOND, THIRD, FOURTH] = WORDS as [Word, Word, Word, Word];
type Word = (typeof WORDS)[number];
const keyOf = (word: Word) => `${word.id}:${word.kana}:reading`;

let reader: User;
let other: User;
let now: number;
let file: ImportedCard[];
/** The deck of what the reader studies here. */
let mine: number;

const dayOf = (at: number | Date) => studyDayOf(new Date(at).getTime(), ZONE, 4);
const everything = () => everythingOf(reader.id);
const cardOf = async (word: Word) => {
  const rows: Array<Record<string, unknown> & { due_at: Date }> = await TestDataSource.query(
    'SELECT * FROM "StudyCard" WHERE user_id = $1 AND word_id = $2',
    [reader.id, word.id],
  );
  return rows[0];
};
const study = (word: Word, rating: 1 | 3, at: number) => {
  const answer = review({ id: word.id, kana: [word.kana] }, rating, at, { deckId: mine });
  return saveReviews(TestDataSource, reader.id, [answer]).then(() => answer.clientId);
};
const undo = (id: number) => undoImport(TestDataSource, reader.id, id);
const bring = async (cards: ImportedCard[], start: Parameters<typeof sendFile>[3] = {}, settings = false) => {
  const id = await sendFile(reader.id, cards, LOOKUP, start);
  await bringIn(reader.id, id, LOOKUP, { settings });
  return id;
};

beforeEach(async () => {
  // 08:01Z is 03:01 in America/Bogota: still yesterday if the day starts at 4, already today if it starts at 3.
  // CI ran this suite at that hour and undo rebuilt under the imported clock, so due_at landed a day late.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-29T08:01:06.000Z') });
  ({ regular: reader, david: other } = (await seedCoreFixtures()).users);
  await storeWords(WORDS);
  now = Date.now();
  const roll = dice(11);
  file = WORDS.map((word) => studiedCard(word, roll, now, ZONE));
  ({ deck: mine } = await seedDeck(reader.id, [], { name: 'Mine' }));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('taking an import back', () => {
  /** Some words studied here before and after the file's own answers, one deleted, and one of the lists. */
  const studyHere = async () => {
    await updateStudySettings(TestDataSource, reader.id, { timeZone: ZONE, newPerDay: 15 });
    await study(FIRST, 3, now - 400 * DAY);
    await study(FIRST, 1, now - 30 * DAY);
    await study(SECOND, 3, now - MINUTE);
    await undoReview(TestDataSource, reader.id, await study(SECOND, 1, now - 2 * MINUTE));
    await study(THIRD, 3, now - 200 * DAY);
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(THIRD)]);
    await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(FOURTH)], { deckId: mine });
    await editCard(TestDataSource, reader.id, keyOf(SECOND), { note: 'mine' });
    await replaceSourceVocabulary(
      TestDataSource,
      reader.id,
      'jiten',
      [FIRST.id, 5],
      [VOCAB_STATE.LEARNING, VOCAB_STATE.KNOWN],
      [now - 9 * DAY, now - 8 * DAY],
      [3, 0],
      [true, false],
      [2, 1],
      [0, 0],
      [77, 0],
    );
  };

  it('leaves the reader with exactly what they had', async () => {
    await studyHere();
    const before = await everything();
    const cards: ImportedCard[] = [
      ...file.map((card) => ({ ...card, meaning: 'from the file', note: 'also from it' })),
      { word: FIRST.text, state: 'known' },
      { word: FOURTH.text, state: 'ignored' },
    ];

    const id = await bring(
      cards,
      {
        source: 'jiten',
        settings: {
          retention: 0.85,
          newPerDay: 40,
          dayStartHour: 3,
          relearningSteps: [1, 5],
          longestWait: 180,
          weekdayLoad: [0, 1, 1, 1, 1, 1, 0.5],
        },
      },
      true,
    );
    const during = await everything();
    expect(during.cards).toHaveLength(130);
    expect(during.cards.find((card) => card.word_id === THIRD.id)?.removed_at).toBeNull();
    expect(during.sources[0]).toMatchObject({ word_ids: [FIRST.id, 5, FOURTH.id], states: [1, 1, 4] });
    expect(during.settings).toMatchObject({
      retention: 0.85,
      newPerDay: 40,
      dayStartHour: 3,
      options: { longestWait: 180, weekdayLoad: [0, 1, 1, 1, 1, 1, 0.5] },
    });
    await undo(id);

    expect(await everything()).toEqual(before);
    expect(await findImport(TestDataSource, reader.id, id)).toMatchObject({ status: 'undone', error: null });
  });

  it('puts a word that it brought back in the deck where it was, though that one is gone', async () => {
    await updateStudySettings(TestDataSource, reader.id, { timeZone: ZONE });
    await study(THIRD, 3, now - 200 * DAY);
    await deleteDeck(TestDataSource, reader.id, mine, { moveTo: null, lose: false });
    const before = await everything();
    const id = await bring(file.slice(0, 4));
    expect(await cardOf(THIRD)).toMatchObject({ removed_at: null });
    expect((await cardOf(THIRD))?.deck_id).toBe((await cardOf(FIRST))?.deck_id);
    await undo(id);
    expect(await everything()).toEqual(before);

    // And it still comes back with that one.
    await restoreDeck(TestDataSource, reader.id, mine, null);
    expect(await cardOf(THIRD)).toMatchObject({ deck_id: mine, removed_at: null });
  });

  it('leaves a reader who had never studied here as if they had just come', async () => {
    const before = await everything();

    const id = await bring(file, { timeZone: ZONE, settings: { newPerDay: 40 } }, true);
    // What changes without the reader: the search for their weights, and the settings there are.
    await TestDataSource.query('UPDATE "StudySettings" SET weights_reviews = 900 WHERE user_id = $1', [reader.id]);
    await TestDataSource.query(
      `UPDATE "StudyBatch" SET before = before #- '{settings,now,options,clock}' WHERE id = $1`,
      [id],
    );
    await undo(id);

    expect(before.settings.started).toBe(false);
    expect(await everything()).toEqual(before);
  });

  describe('goes back to the memory there was', () => {
    const [older, newer] = ([6, 7] as const).map((version) => usualWeights(version).with(2, 3)) as [number[], number[]];
    const memory = async () => {
      const { weights, weightsFrom, kept, options } = await loadStudySettings(TestDataSource, reader.id);
      return { weights, weightsFrom, kept, fsrs: options.fsrs };
    };
    const change = (patch: StudySettingsPatch) => updateStudySettings(TestDataSource, reader.id, patch);

    it('with the FSRS of before, and the weights of each one', async () => {
      await change({ options: { fsrs: 6 } });
      const before = await memory();
      const id = await bring(file, { settings: { fsrs: 7, weights: newer } }, true);
      expect(await memory()).toMatchObject({ weights: newer, weightsFrom: 'import', fsrs: 7 });

      await undo(id);
      expect(await memory()).toEqual(before);
    });

    it('with weights that go on being worked out from their answers', async () => {
      await change({ weights: newer, weightsFrom: 'fit' });
      const before = await memory();
      const id = await bring(file, { settings: { newPerDay: 40 } }, true);
      await undo(id);
      expect(await memory()).toEqual(before);

      await undo(await bring(file, { settings: { fsrs: 6, weights: older } }, true));
      expect(await memory()).toEqual(before);
    });

    it('also when the reader has gone back to the other FSRS by themself', async () => {
      const id = await bring(file, { settings: { fsrs: 6, weights: older } }, true);
      await change({ options: { fsrs: 7 } });
      expect((await memory()).kept).toMatchObject({ 6: { weights: older } });

      await undo(id);
      expect(await memory()).toEqual({ weights: null, weightsFrom: null, kept: {}, fsrs: 7 });
    });

    it('but for the weights that there are since', async () => {
      const id = await bring(file, { settings: { fsrs: 6, weights: older } }, true);
      const better = older.with(3, 15);
      await change({ weights: better, weightsFrom: 'fit' });
      await change({ options: { fsrs: 7 } });

      await undo(id);
      expect(await memory()).toMatchObject({ weights: null, kept: { 6: { weights: better, weightsFrom: 'fit' } } });
    });
  });

  it('leaves the clock and the settings of one who began to study here with it', async () => {
    const id = await bring(file, { timeZone: ZONE, settings: { newPerDay: 40 } }, true);
    await study(FIRST, 3, now);

    await undo(id);

    expect(await loadStudySettings(TestDataSource, reader.id)).toMatchObject({
      started: true,
      timeZone: ZONE,
      newPerDay: 10,
    });
  });

  it('keeps what the reader did since', async () => {
    await updateStudySettings(TestDataSource, reader.id, { timeZone: ZONE });
    const id = await bring(file, { settings: { newPerDay: 40, retention: 0.85 } }, true);
    await study(FIRST, 3, now);
    await editCard(TestDataSource, reader.id, keyOf(SECOND), { note: 'typed here' });
    await updateStudySettings(TestDataSource, reader.id, { retention: 0.92 });
    const due = (await cardOf(FIRST))?.due_at;

    await undo(id);

    const { cards, answers } = await everything();
    expect(answers).toHaveLength(1);
    expect(cards.map((card) => card.word_id)).toEqual([FIRST.id, SECOND.id]);
    // Its date came from an answer given here, so it does not move.
    expect((await cardOf(FIRST))?.due_at).toEqual(due);
    expect(await cardOf(SECOND)).toMatchObject({ state: 0, note: 'typed here' });
    expect(await loadStudySettings(TestDataSource, reader.id)).toMatchObject({ newPerDay: 10, retention: 0.92 });
  });

  it('works on one that was still coming in, and stops its job', async () => {
    const id = await sendFile(reader.id, file, LOOKUP, { timeZone: ZONE });
    await beginApply(TestDataSource, reader.id, id, BARE);
    const transaction = TestDataSource.transaction.bind(TestDataSource);
    const cut = vi.spyOn(TestDataSource, 'transaction');
    let calls = 0;
    let undone: Promise<void> | undefined;
    // The reader changes their mind while the first hundred cards come in.
    cut.mockImplementation((async (run: (db: unknown) => Promise<unknown>) => {
      calls += 1;
      if (calls === 2) undone = undo(id);
      return transaction(run as never);
    }) as never);

    expect(await applyImport(TestDataSource, String(id), LOOKUP)).toBeNull();
    await undone;
    cut.mockRestore();

    expect(await everything()).toMatchObject({ cards: [], answers: [], settings: { started: false } });
    expect((await findImport(TestDataSource, reader.id, id)).status).toBe('undone');
  });

  it('goes on when it was cut off, and says meanwhile that something is wrong', async () => {
    const id = await bring(file, { timeZone: ZONE });
    const transaction = TestDataSource.transaction.bind(TestDataSource);
    const cut = vi.spyOn(TestDataSource, 'transaction');
    let calls = 0;
    cut.mockImplementation((async (run: (db: unknown) => Promise<unknown>) => {
      calls += 1;
      if (calls === 3) throw new Error('the process died');
      return transaction(run as never);
    }) as never);
    await expect(undo(id)).rejects.toThrow('the process died');
    cut.mockRestore();

    expect((await findImport(TestDataSource, reader.id, id)).status).toBe('failed');
    await expect(beginApply(TestDataSource, reader.id, id, BARE)).rejects.toThrow('cannot be brought in');
    await undo(id);

    expect((await findImport(TestDataSource, reader.id, id)).status).toBe('undone');
    expect(await everything()).toMatchObject({ cards: [], answers: [], settings: { started: false } });
    await undo(id);
  });

  it('takes away the cards of two imports that met, whichever goes first', async () => {
    await updateStudySettings(TestDataSource, reader.id, { timeZone: ZONE });
    const anki = file.slice(0, 2);
    const jpdb = anki.map(
      (card): ImportedCard => ({
        ...card,
        dueAt: undefined,
        days: undefined,
        reviews: [[now - 700 * DAY, 3, 0, 0]],
      }),
    );
    const first = await bring(anki);
    const afterFirst = await everything();
    const second = await bring(jpdb, { source: 'jpdb' });
    expect((await everything()).answers).toHaveLength(afterFirst.answers.length + 2);

    await undo(second);
    expect(await everything()).toEqual(afterFirst);

    const third = await bring(jpdb, { source: 'jpdb' });
    await undo(first);
    expect((await everything()).answers).toHaveLength(2);
    await undo(third);
    expect(await everything()).toMatchObject({ cards: [], answers: [] });
  });

  it('leaves what a later one brought back since, which goes with that one', async () => {
    await updateStudySettings(TestDataSource, reader.id, { timeZone: ZONE });
    await study(THIRD, 3, now - 200 * DAY);
    await deleteDeck(TestDataSource, reader.id, mine, { moveTo: null, lose: false });
    const start = await everything();
    const cards: ImportedCard[] = [
      ...file.slice(0, 1),
      ...[SECOND, THIRD].map((word): ImportedCard => ({ word: word.text, state: 'new' })),
    ].map((card) => ({ ...card, meaning: 'from the file' }));
    const first = await bring(cards);
    const [deck] = await loadDecks(TestDataSource, reader.id);
    await deleteDeck(TestDataSource, reader.id, deck?.id ?? 0, { moveTo: null, lose: false });
    const second = await bring(cards);
    const before = await everything();
    expect(before.cards.map((card) => card.removed_at)).toEqual([null, null, null]);

    await undo(first);
    const ofSecond = <T extends object>(rows: T[]) =>
      rows.map((row) => ('batch_id' in row && row.batch_id !== null ? { ...row, batch_id: String(second) } : row));
    const after = await everything();
    expect(after.cards).toEqual(ofSecond(before.cards));
    expect(after.answers).toEqual(ofSecond(before.answers));

    await undo(second);
    expect(await everything()).toEqual(start);
  });

  it('can be brought in again afterwards', async () => {
    await updateStudySettings(TestDataSource, reader.id, { timeZone: ZONE });
    await undo(await bring(file));

    await bring(file);

    const { cards, answers } = await everything();
    expect(answers).toHaveLength(file.reduce((sum, card) => sum + (card.reviews?.length ?? 0), 0));
    expect(cards.map((card) => dayOf(card.due_at as Date))).toEqual(file.map((card) => dayOf(card.dueAt ?? 0)));
  });

  it('is only for one that began to come in', async () => {
    const id = await sendFile(reader.id, file.slice(0, 2), LOOKUP);

    await expect(undo(id)).rejects.toThrow('brought nothing in');
    await expect(undoImport(TestDataSource, reader.id + 1, id)).rejects.toThrow('Import not found');
  });
});

describe('words the reader only said something about', () => {
  it('join what that app says of their vocabulary, not their cards', async () => {
    await bring(
      [
        { word: FIRST.text, state: 'known', addedAt: now - 9 * DAY },
        { word: SECOND.text, state: 'ignored' },
        { word: THIRD.text, state: 'new' },
      ],
      { source: 'jpdb' },
    );

    const { cards, sources, profile } = await everything();
    expect(cards.map((card) => card.word_id)).toEqual([THIRD.id]);
    expect(sources).toMatchObject([{ source: 'jpdb', word_ids: [FIRST.id, SECOND.id], states: [1, 4] }]);
    expect(sources[0]?.observed_at).toMatchObject([String(now - 9 * DAY), expect.any(String)]);
    expect(profile).toMatchObject([{ known_ids: [FIRST.id], ignored_ids: [SECOND.id] }]);
  });
});

describe('our own backup', () => {
  /** What the site makes of the file it wrote. */
  const readBackup = async (userId: number) => {
    const { cards } = await exportStudyPage(TestDataSource, { id: userId } as Parameters<typeof exportStudyPage>[1], {
      after: '0',
      limit: 500,
      content: false,
      removed: true,
      locale: 'en',
    });
    const file = cards.map(
      (card): ImportedCard => ({
        word: card.word,
        reading: card.key.split(':')[1],
        wordId: Number(card.key.split(':')[0]),
        state: card.schedule.state === 'new' ? 'new' : card.schedule.state === 'review' ? 'review' : 'learning',
        ...(card.suspended ? { paused: true } : {}),
        dueAt: card.schedule.dueAt,
        days: card.schedule.intervalDays || undefined,
        addedAt: card.addedAt,
        reviews: card.reviews.map(
          ({ at, rating, ms, interval, id, segment, origin }): ImportedReview => [
            at,
            rating,
            ms,
            interval,
            id,
            segment,
            origin,
          ],
        ),
        meaning: card.meaning ?? undefined,
        note: card.note ?? undefined,
        key: card.key,
        addedFrom: card.addedFrom,
        segment: card.segment ?? undefined,
        ...(card.pinned ? { pinned: true } : {}),
        deck: card.deck ?? undefined,
      }),
    );
    return { cards, file };
  };

  const fillAccount = async () => {
    await updateStudySettings(TestDataSource, reader.id, { timeZone: ZONE });
    const { segments } = await seedTitle(['山を見た', '川を見た']);
    const scene = segments[0]?.id ?? null;
    await bring(file.slice(4, 40));
    await saveReviews(TestDataSource, reader.id, [
      review({ id: FIRST.id, kana: [FIRST.kana] }, 1, now - 20 * DAY, { segmentId: scene, deckId: mine }),
      review({ id: FIRST.id, kana: [FIRST.kana] }, 3, now - 20 * DAY + 11 * MINUTE, { deckId: mine }),
      review({ id: SECOND.id, kana: [SECOND.kana] }, 3, now - 5 * DAY, { segmentId: scene, deckId: mine }),
      review({ id: SECOND.id, kana: [SECOND.kana] }, 1, now - 5 * MINUTE, { deckId: mine }),
    ]);
    await editCard(TestDataSource, reader.id, keyOf(SECOND), {
      meaning: 'mine',
      note: 'mine too',
      segmentId: scene,
      pinned: true,
    });
    await actOnCards(TestDataSource, reader.id, 'restart', [keyOf(WORDS[6] as Word)]);
    await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(FIRST), keyOf(THIRD)], { deckId: mine });
  };

  it('gives another account the same cards, to the last answer', async () => {
    await fillAccount();
    const { cards, file: backup } = await readBackup(reader.id);
    await updateStudySettings(TestDataSource, other.id, { timeZone: ZONE });

    await bringIn(other.id, await sendFile(other.id, backup, LOOKUP, { source: 'nadeshiko' }), LOOKUP);

    const restored = (await readBackup(other.id)).cards;
    // Only a word nobody has answered is due "now", whenever that is.
    const comparable = (list: typeof cards) =>
      list.map((card) =>
        card.schedule.state === 'new' ? { ...card, schedule: { ...card.schedule, dueAt: 0 } } : card,
      );
    expect(comparable(restored)).toEqual(comparable(cards));
  });

  it('brings back what was deleted by mistake, and nothing else moves', async () => {
    await fillAccount();
    const { file: backup } = await readBackup(reader.id);
    const before = await everything();
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(SECOND), keyOf(WORDS[10] as Word)]);

    const id = await bring(backup, { source: 'nadeshiko' });

    expect(await everything()).toEqual(before);
    await undo(id);
    expect((await cardOf(SECOND))?.removed_at).not.toBeNull();
  });
});
