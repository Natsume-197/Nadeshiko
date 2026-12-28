import { beforeEach, describe, expect, it } from 'vitest';
import type { User } from '@app/models';
import { actOnCards, editCard, moveCard } from '@app/services/study/actions';
import { addCards, resolveReadings, type NewCard } from '@app/services/study/cards';
import { saveReviews } from '@app/services/study/reviews';
import { setManualMark } from '@app/services/vocabulary/repository';
import { VOCAB_STATE } from '@app/services/vocabulary/types';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  KAO,
  keyOf,
  knew,
  NOMU,
  seedTitle,
  seedWords,
  TABERU,
  YABAI,
  type SeedWord,
} from '../../helpers/studyFixtures';

setupTestSuite();

let reader: User;

const cards = () =>
  TestDataSource.query(
    `SELECT word_id, reading, added_from, segment_id, pinned, meaning, note, state,
            suspended_at IS NOT NULL AS suspended, removed_at IS NOT NULL AS removed
       FROM "StudyCard" WHERE user_id = $1 ORDER BY id`,
    [reader.id],
  );
const cardFor = (word: SeedWord, more: Partial<NewCard> = {}): NewCard => ({
  wordId: word.id,
  reading: word.kana[0] as string,
  origin: 'word',
  ...more,
});
const act = (action: Parameters<typeof actOnCards>[2], ...words: SeedWord[]) =>
  actOnCards(TestDataSource, reader.id, action, words.map(keyOf));

beforeEach(async () => {
  reader = (await seedCoreFixtures()).users.regular;
  await seedWords([TABERU, NOMU, KAO, YABAI]);
});

describe('one word, one card', () => {
  it('is the same card saved from two places', async () => {
    const first = await addCards(TestDataSource, reader.id, [cardFor(TABERU)]);
    const second = await addCards(TestDataSource, reader.id, [cardFor(TABERU, { origin: 'scene', segmentId: 77 })]);

    expect(first).toEqual([{ key: keyOf(TABERU), added: true }]);
    expect(second).toEqual([{ key: keyOf(TABERU), added: false }]);
    expect(await cards()).toMatchObject([{ added_from: 'word', segment_id: null }]);
  });

  it('is the same card in katakana, in hiragana and conjugated', async () => {
    const readings = await resolveReadings(TestDataSource, [
      { wordId: YABAI.id, reading: 'ヤバい' },
      { wordId: YABAI.id, reading: 'やばい' },
      { wordId: YABAI.id, reading: 'やばかった' },
      { wordId: YABAI.id },
    ]);

    expect(readings).toEqual(['やばい', 'やばい', 'やばい', 'やばい']);
  });

  it('has no reading for a word the dictionary does not have', async () => {
    expect(await resolveReadings(TestDataSource, [{ wordId: 999_999_999, reading: 'ない' }])).toEqual([null]);
  });

  it('is created once when a request repeats it', async () => {
    const added = await addCards(TestDataSource, reader.id, [cardFor(TABERU), cardFor(TABERU)]);

    expect(added).toHaveLength(1);
    expect(await cards()).toHaveLength(1);
  });
});

describe('what a reader can do to a card', () => {
  beforeEach(async () => {
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, Date.now())]);
  });

  it.each([
    ['suspend', 'resume', { suspended: true, removed: false }],
    ['remove', 'restore', { suspended: false, removed: true }],
  ] as const)('%s can be taken back with %s, keeping its progress', async (action, opposite, after) => {
    expect((await act(action, TABERU)).cards).toBe(1);
    expect(await cards()).toMatchObject([after]);

    await act(opposite, TABERU);
    expect(await cards()).toMatchObject([{ suspended: false, removed: false, state: 2 }]);
  });

  it('comes back with its progress when a removed word is saved again', async () => {
    await act('remove', TABERU);

    const added = await addCards(TestDataSource, reader.id, [cardFor(TABERU)]);

    expect(added).toEqual([{ key: keyOf(TABERU), added: true }]);
    expect(await cards()).toMatchObject([{ removed: false, state: 2 }]);
  });

  it('comes back too when it was only paused', async () => {
    await act('suspend', TABERU);

    const added = await addCards(TestDataSource, reader.id, [cardFor(TABERU)]);

    expect(added).toEqual([{ key: keyOf(TABERU), added: true }]);
    expect(await cards()).toMatchObject([{ suspended: false, state: 2 }]);
  });

  it.each(['suspend', 'remove'] as const)('keeps the scene the reader pinned after "%s"', async (action) => {
    await editCard(TestDataSource, reader.id, keyOf(TABERU), { segmentId: 5, pinned: true });
    await act(action, TABERU);

    await addCards(TestDataSource, reader.id, [cardFor(TABERU, { origin: 'scene', segmentId: 77 })]);

    expect(await cards()).toMatchObject([{ suspended: false, removed: false, segment_id: 5, pinned: true }]);
  });

  it('"I know it" stops the word and says so in the vocabulary; taking it back leaves both as they were', async () => {
    const marks = () =>
      TestDataSource.query(`SELECT word_id, state FROM "UserVocabularyMark" WHERE user_id = $1`, [reader.id]);

    await act('known', TABERU);
    expect(await cards()).toMatchObject([{ suspended: true }]);
    expect(await marks()).toEqual([{ word_id: TABERU.id, state: 1 }]);

    await act('unmark', TABERU);
    expect(await cards()).toMatchObject([{ suspended: false }]);
    expect(await marks()).toEqual([]);
  });

  describe('with a card by ear too', () => {
    const ear = keyOf(TABERU).replace('reading', 'listening');
    const onKeys = (action: Parameters<typeof actOnCards>[2], keys: string[], existing = false) =>
      actOnCards(TestDataSource, reader.id, action, keys, { existing });
    /** Which of the two still come up. */
    const coming = async () =>
      (await cards()).map((card: { suspended: boolean; removed: boolean }) => !card.suspended && !card.removed);

    beforeEach(async () => {
      await addCards(TestDataSource, reader.id, [cardFor(TABERU, { kind: 'listening' })]);
    });

    it.each([
      ['suspend', 'resume'],
      ['remove', 'restore'],
    ] as const)('%s stops the word in both ways, and %s brings back what it stopped', async (action, opposite) => {
      await onKeys(action, [keyOf(TABERU)]);
      expect(await coming()).toEqual([false, false]);
      await onKeys(opposite, [keyOf(TABERU)]);
      expect(await coming()).toEqual([true, true]);

      // Stopped by itself an hour before, it stays like that.
      await onKeys(action, [ear]);
      await TestDataSource.query(
        `UPDATE "StudyCard" SET suspended_at = suspended_at - interval '1 hour', removed_at = removed_at - interval '1 hour'`,
      );
      expect(await coming()).toEqual([true, false]);
      await onKeys(action, [keyOf(TABERU)]);
      await onKeys(opposite, [keyOf(TABERU)]);
      expect(await coming()).toEqual([true, false]);
    });

    it('each one is changed by itself where both are listed', async () => {
      await onKeys('suspend', [keyOf(TABERU)], true);
      expect(await coming()).toEqual([false, true]);
      await onKeys('remove', [ear], true);
      expect(await coming()).toEqual([false, false]);
      await onKeys('resume', [keyOf(TABERU)], true);
      expect(await coming()).toEqual([true, false]);
    });
  });

  it('works on a word a list was showing, which had no card yet', async () => {
    await act('suspend', NOMU);

    expect(await cards()).toMatchObject([
      { word_id: TABERU.id, suspended: false },
      { word_id: NOMU.id, suspended: true, state: 0 },
    ]);
  });

  it('leaves out words that do not exist', async () => {
    const result = await actOnCards(TestDataSource, reader.id, 'suspend', ['999999999:ない:reading']);

    expect(result).toEqual({ cards: 0, undo: [], paused: [], known: [], ignored: [] });
  });

  it('says which cards were already resting and why, so that undo can leave them as they were', async () => {
    await addCards(TestDataSource, reader.id, [cardFor(NOMU), cardFor(KAO), cardFor(YABAI)]);
    await act('suspend', NOMU);
    await act('known', KAO);
    await act('ignore', YABAI);

    const result = await act('remove', TABERU, NOMU, KAO, YABAI);

    const why = { paused: [keyOf(NOMU)], known: [keyOf(KAO)], ignored: [keyOf(YABAI)] };
    expect(result).toEqual({ cards: 4, undo: [], ...why });
  });

  it('no longer goes against what they had said of its word', async () => {
    const marks = async () =>
      (
        await TestDataSource.query(
          `SELECT word_id, state FROM "UserVocabularyMark" WHERE user_id = $1 ORDER BY state`,
          [reader.id],
        )
      ).map((mark: { word_id: number; state: number }) => [mark.word_id, mark.state]);
    await setManualMark(TestDataSource, reader.id, TABERU.id, VOCAB_STATE.LEARNING);
    await act('remove', TABERU);
    expect(await marks()).toEqual([]);

    await act('known', TABERU);
    await act('ignore', NOMU);
    expect(await marks()).toEqual([
      [TABERU.id, VOCAB_STATE.KNOWN],
      [NOMU.id, VOCAB_STATE.IGNORED],
    ]);
    // Taking the card away says nothing against that, and studying it again does.
    await act('remove', TABERU);
    expect(await marks()).toHaveLength(2);
    await act('restore', TABERU);
    await act('resume', NOMU);
    expect(await marks()).toEqual([]);
    expect(await cards()).toMatchObject([
      { word_id: TABERU.id, removed: false, suspended: false },
      { word_id: NOMU.id, removed: false, suspended: false },
    ]);
  });

  it('comes back from "I know it" with the mark taken away, also when the site counts the word under another id', async () => {
    const watashi: SeedWord = { id: 1311110, kanji: ['私'], kana: ['わたし'] };
    await seedWords([watashi]);
    await addCards(TestDataSource, reader.id, [cardFor(watashi)]);
    await act('known', TABERU);
    await setManualMark(TestDataSource, reader.id, 2842390, VOCAB_STATE.KNOWN);

    const result = await act('resume', TABERU, watashi);

    expect(result.known.toSorted()).toEqual([keyOf(watashi), keyOf(TABERU)]);
    expect(await cards()).toMatchObject([{ suspended: false }, { suspended: false }]);
    const marks = await TestDataSource.query(`SELECT word_id FROM "UserVocabularyMark" WHERE user_id = $1`, [
      reader.id,
    ]);
    expect(marks).toEqual([]);
  });
});

describe('moving a card to the right word', () => {
  const scenes = () =>
    TestDataSource.query(`SELECT rating, segment_id FROM "StudyReview" WHERE user_id = $1`, [reader.id]);

  beforeEach(async () => {
    const { segments } = await seedTitle(['食べる']);
    const segmentId = segments[0]?.id as number;
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, Date.now(), { segmentId })]);
    await editCard(TestDataSource, reader.id, keyOf(TABERU), { note: 'mío', segmentId, pinned: true });
  });

  it('keeps its history and what the reader wrote, without the scenes of the old word', async () => {
    const moved = await moveCard(TestDataSource, reader.id, keyOf(TABERU), { wordId: YABAI.id, reading: 'ヤバい' });

    expect(moved).toBe(keyOf(YABAI));
    expect(await cards()).toMatchObject([
      { word_id: YABAI.id, reading: 'やばい', state: 2, note: 'mío', segment_id: null, pinned: false },
    ]);
    expect(await scenes()).toEqual([{ rating: 3, segment_id: null }]);
  });

  it('takes the card by ear along, whichever of the two is moved', async () => {
    const ear = (word: SeedWord) => keyOf(word).replace('reading', 'listening');
    await addCards(TestDataSource, reader.id, [cardFor(TABERU, { kind: 'listening' })]);

    expect(await moveCard(TestDataSource, reader.id, keyOf(TABERU), { wordId: YABAI.id, reading: null })).toBe(
      keyOf(YABAI),
    );
    expect(await cards()).toMatchObject([{ word_id: YABAI.id }, { word_id: YABAI.id }]);
    expect(await moveCard(TestDataSource, reader.id, ear(YABAI), { wordId: KAO.id, reading: null })).toBe(ear(KAO));
    expect(await cards()).toMatchObject([
      { word_id: KAO.id, reading: 'かお' },
      { word_id: KAO.id, reading: 'かお' },
    ]);

    await addCards(TestDataSource, reader.id, [cardFor(NOMU, { kind: 'listening' })]);
    await expect(moveCard(TestDataSource, reader.id, keyOf(KAO), { wordId: NOMU.id, reading: null })).rejects.toThrow(
      'That word already has a card',
    );
  });

  it('is refused when that word has a card, even a removed one, and when there is no such word or card', async () => {
    await addCards(TestDataSource, reader.id, [cardFor(NOMU)]);
    await act('remove', NOMU);
    const move = (key: string, wordId: number) => moveCard(TestDataSource, reader.id, key, { wordId, reading: null });

    await expect(move(keyOf(TABERU), NOMU.id)).rejects.toThrow('That word already has a card');
    await expect(move(keyOf(TABERU), 999_999_999)).rejects.toThrow('Card or word not found');
    await expect(move(keyOf(KAO), YABAI.id)).rejects.toThrow('Card or word not found');
    expect(await move(keyOf(TABERU), TABERU.id)).toBe(keyOf(TABERU));
    expect(await cards()).toMatchObject([{ word_id: TABERU.id, pinned: true }, { word_id: NOMU.id }]);
  });
});

describe('editing a card', () => {
  it('changes only what was sent', async () => {
    await addCards(TestDataSource, reader.id, [cardFor(KAO, { segmentId: 5 })]);

    await editCard(TestDataSource, reader.id, keyOf(KAO), { meaning: 'cara', pinned: true });
    await editCard(TestDataSource, reader.id, keyOf(KAO), { note: 'de frente' });
    expect(await cards()).toMatchObject([{ meaning: 'cara', note: 'de frente', pinned: true, segment_id: 5 }]);

    await editCard(TestDataSource, reader.id, keyOf(KAO), { meaning: null, segmentId: 9 });
    expect(await cards()).toMatchObject([{ meaning: null, note: 'de frente', segment_id: 9 }]);
  });

  it('says when there is no such word', async () => {
    expect(await editCard(TestDataSource, reader.id, '999999999:ない:reading', { note: 'x' })).toBe(false);
  });
});
