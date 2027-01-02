/** Background Anki import against the real schema: staging, the single apply on the last chunk, and rollback. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import type { StoredWord } from '@app/services/dictionary/identify';
import { buildWordAttributionLookup } from '@app/services/search/segmentDocument/wordAttribution';
import * as wordAttributionLookup from '@app/services/search/segmentDocument/wordAttributionLookup';
import * as repoSvc from '@app/services/vocabulary/repository';
import { vocabularyProfileCache } from '@app/services/vocabulary/profileCache';
import {
  failInterruptedAnkiImports,
  failLostAnkiImport,
  getAnkiImportStatus,
  MAX_ANKI_IMPORT_ITEMS,
  processAnkiImportJob,
  stageAnkiChunk,
  AnkiImportError,
} from '@app/services/vocabulary/ankiImport';
import type { AnkiNoteItem } from '@app/services/vocabulary/importers';
import { VOCAB_STATE } from '@app/services/vocabulary/types';

setupTestSuite();

function makeWord(id: number, kanji: string, kana: string): StoredWord {
  return {
    id,
    source: 'jmdict',
    common: true,
    active: true,
    jlpt: null,
    frequency: { rank: 100, perMillion: 100 },
    forms: [
      { idx: 0, text: kanji, kana: false, common: true, tags: [], applies_to_kanji: [], active: true },
      { idx: 1, text: kana, kana: true, common: true, tags: [], applies_to_kanji: ['*'], active: true },
    ],
    senses: [
      {
        idx: 0,
        lang: 'eng',
        pos: ['n'],
        misc: [],
        field: [],
        dialect: [],
        info: [],
        applies_to_kanji: [],
        applies_to_kana: [],
        glosses: [],
      },
    ],
  };
}

const WORDS: Array<[number, string, string]> = [
  [1001, '猫', 'ねこ'],
  [1002, '犬', 'いぬ'],
  [1003, '鳥', 'とり'],
  [1004, '魚', 'さかな'],
];
const lookup = buildWordAttributionLookup(
  WORDS.map(([id, k, r]) => makeWord(id, k, r)),
  WORDS.map(([id, k]) => ({ key: k, word_id: id })),
);

const note = (noteId: number, rawWord: string, intervalDays: number, reps: number): AnkiNoteItem => ({
  noteId,
  rawWord,
  intervalDays,
  reps,
});

let userId: number;

async function ankiSource(): Promise<{ word_ids: number[]; states: number[] } | undefined> {
  const rows = await TestDataSource.query(
    `SELECT word_ids, states FROM "UserVocabularySource" WHERE user_id = $1 AND source = 'anki'`,
    [userId],
  );
  return rows[0];
}

async function revision(): Promise<number> {
  const rows = await TestDataSource.query(`SELECT vocabulary_revision FROM "User" WHERE id = $1`, [userId]);
  return rows[0].vocabulary_revision;
}

async function chunkCount(importId: number): Promise<number> {
  const rows = await TestDataSource.query(
    `SELECT count(*)::int AS n FROM "UserVocabularyImportChunk" WHERE import_id = $1`,
    [importId],
  );
  return rows[0].n;
}

/** Uploads `chunks` as one import and runs its job, as the worker would. */
async function runImport(chunks: AnkiNoteItem[][], replace = true) {
  const enqueue = vi.fn().mockResolvedValue(undefined);
  let importId: number | undefined;
  for (let i = 0; i < chunks.length; i++) {
    const status = await stageAnkiChunk(
      TestDataSource,
      userId,
      {
        importId,
        chunkIndex: i,
        chunkTotal: chunks.length,
        items: chunks[i]!,
        config: { decksQuery: 'deck:Mining' },
        replace,
      },
      enqueue,
    );
    importId = status.importId;
  }
  expect(enqueue).toHaveBeenCalledTimes(1);
  return { importId: importId!, result: await processAnkiImportJob(importId!, TestDataSource) };
}

describe('vocabulary/ankiImport', () => {
  beforeEach(async () => {
    vi.spyOn(wordAttributionLookup, 'loadWordAttributionLookup').mockResolvedValue(lookup);
    const rows = await TestDataSource.query(
      `INSERT INTO "User" (username, email, is_verified, is_active, role)
       VALUES ('anki-import-test', 'anki-import-test@example.com', true, true, 'USER') RETURNING id`,
    );
    userId = rows[0].id;
  });

  afterEach(() => {
    vocabularyProfileCache.clear();
    vi.restoreAllMocks();
  });

  it('stages chunks and applies the import only when the last chunk arrives', async () => {
    const enqueue = vi.fn().mockResolvedValue(undefined);
    const first = await stageAnkiChunk(
      TestDataSource,
      userId,
      { chunkIndex: 0, chunkTotal: 2, items: [note(1, '猫', 30, 9), note(2, '犬', 3, 2)], config: null, replace: true },
      enqueue,
    );
    expect(first).toMatchObject({ status: 'reading', chunkTotal: 2, chunksReceived: 1, totalItems: 2 });
    expect(enqueue).not.toHaveBeenCalled();
    expect(await ankiSource()).toBeUndefined();

    // Re-sending a chunk (a retried request) replaces it rather than adding notes.
    await stageAnkiChunk(
      TestDataSource,
      userId,
      {
        importId: first.importId,
        chunkIndex: 0,
        chunkTotal: 2,
        items: [note(1, '猫', 30, 9), note(2, '犬', 3, 2)],
        config: null,
        replace: true,
      },
      enqueue,
    );
    expect(enqueue).not.toHaveBeenCalled();

    const last = await stageAnkiChunk(
      TestDataSource,
      userId,
      // Never reviewed: becomes `new`, not skipped.
      {
        importId: first.importId,
        chunkIndex: 1,
        chunkTotal: 2,
        items: [note(3, '鳥', 0, 0)],
        config: null,
        replace: true,
      },
      enqueue,
    );
    expect(last).toMatchObject({ status: 'processing', chunksReceived: 2, totalItems: 3 });
    expect(enqueue).toHaveBeenCalledWith(first.importId);
    // Queued, not applied: the request path never writes the vocabulary.
    expect(await ankiSource()).toBeUndefined();

    const done = await processAnkiImportJob(first.importId, TestDataSource);
    expect(done).toMatchObject({ status: 'applied', matched: 3, unmatched: 0, skipped: 0 });
    expect(await ankiSource()).toEqual({
      word_ids: [1001, 1002, 1003],
      states: [VOCAB_STATE.KNOWN, VOCAB_STATE.YOUNG, VOCAB_STATE.NEW],
    });
    const [profile] = await TestDataSource.query(
      `SELECT known_count, young_count, learning_count, new_count FROM "UserVocabulary" WHERE user_id = $1`,
      [userId],
    );
    expect(profile).toEqual({ known_count: 1, young_count: 1, learning_count: 0, new_count: 1 });
    expect(await chunkCount(first.importId)).toBe(0);
    expect(await getAnkiImportStatus(TestDataSource, userId, first.importId)).toMatchObject({
      status: 'applied',
      chunksReceived: 2,
    });

    // A second run of the same job (pg-boss redelivery) is a no-op.
    expect(await processAnkiImportJob(first.importId, TestDataSource)).toBeNull();
  });

  it('leaves the previous vocabulary whole when the apply fails part-way', async () => {
    await runImport([[note(1, '猫', 30, 9), note(2, '犬', 3, 2), note(9, '謎謎謎', 30, 9)]]);
    const before = await ankiSource();
    const revisionBefore = await revision();
    const unmatchedBefore = await TestDataSource.query(
      `SELECT note_id, reason FROM "UserVocabularyUnmatched" WHERE user_id = $1 ORDER BY note_id`,
      [userId],
    );
    expect(unmatchedBefore).toEqual([{ note_id: '9', reason: 'not_in_dict' }]);

    // Fail after every write of the new import has gone through (review queue, settings, source row and merged
    // profile): the transaction must take all of them back.
    const real = repoSvc.replaceSourceVocabulary;
    vi.spyOn(repoSvc, 'replaceSourceVocabulary').mockImplementationOnce(async (...args) => {
      await real(...args);
      throw new Error('disk full');
    });

    const { importId, result } = await runImport([[note(3, '鳥', 0, 0)], [note(4, '魚', 40, 9)]]);
    expect(result).toMatchObject({ status: 'failed', error: 'import_failed' });
    expect(await ankiSource()).toEqual(before);
    expect(await revision()).toBe(revisionBefore);
    expect(
      await TestDataSource.query(
        `SELECT note_id, reason FROM "UserVocabularyUnmatched" WHERE user_id = $1 ORDER BY note_id`,
        [userId],
      ),
    ).toEqual(unmatchedBefore);
    expect(await chunkCount(importId)).toBe(0);
    expect(await getAnkiImportStatus(TestDataSource, userId, importId)).toMatchObject({ status: 'failed' });
  });

  it('leaves the decks that the reader chose while it was on its way', async () => {
    const config = async (): Promise<{ decks_query: string; refreshed: boolean }> =>
      (
        await TestDataSource.query(
          `SELECT decks_query, last_refresh_at IS NOT NULL AS refreshed FROM "AnkiSyncConfig" WHERE user_id = $1`,
          [userId],
        )
      )[0];
    const choose = (decksQuery: string, ago: string) =>
      TestDataSource.query(
        `INSERT INTO "AnkiSyncConfig" (user_id, decks_query, updated_at) VALUES ($1, $2, now() + $3::interval)
         ON CONFLICT (user_id) DO UPDATE SET decks_query = $2, updated_at = now() + $3::interval, last_refresh_at = NULL`,
        [userId, decksQuery, ago],
      );

    await choose('deck:Other', '1 minute');
    await runImport([[note(1, '猫', 30, 9)]]);
    expect(await config()).toEqual({ decks_query: 'deck:Other', refreshed: true });

    await choose('deck:Other', '-1 minute');
    await runImport([[note(1, '猫', 30, 9)]]);
    expect(await config()).toEqual({ decks_query: 'deck:Mining', refreshed: true });
  });

  it('merges an incremental read without letting a new card downgrade a studied word', async () => {
    await runImport([[note(1, '猫', 30, 9), note(2, '犬', 3, 2)]]);
    // Incremental: a fresh note for 猫 (never reviewed) and a brand-new word.
    await runImport([[note(5, '猫', 0, 0), note(6, '魚', 0, 0)]], false);
    expect(await ankiSource()).toEqual({
      word_ids: [1001, 1002, 1004],
      states: [VOCAB_STATE.KNOWN, VOCAB_STATE.YOUNG, VOCAB_STATE.NEW],
    });
  });

  it('rejects chunks for another reader’s import or past the declared total', async () => {
    const enqueue = vi.fn().mockResolvedValue(undefined);
    const first = await stageAnkiChunk(
      TestDataSource,
      userId,
      { chunkIndex: 0, chunkTotal: 2, items: [note(1, '猫', 30, 9)], config: null, replace: true },
      enqueue,
    );
    await expect(
      stageAnkiChunk(
        TestDataSource,
        userId + 1_000_000,
        {
          importId: first.importId,
          chunkIndex: 1,
          chunkTotal: 2,
          items: [note(2, '犬', 3, 2)],
          config: null,
          replace: true,
        },
        enqueue,
      ),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      stageAnkiChunk(
        TestDataSource,
        userId,
        {
          importId: first.importId,
          chunkIndex: 2,
          chunkTotal: 2,
          items: [note(2, '犬', 3, 2)],
          config: null,
          replace: true,
        },
        enqueue,
      ),
    ).rejects.toBeInstanceOf(AnkiImportError);
    expect(await getAnkiImportStatus(TestDataSource, userId + 1_000_000, first.importId)).toBeNull();
  });

  it('closes an import whose chunks add up to more than the total cap', async () => {
    const enqueue = vi.fn().mockResolvedValue(undefined);
    const first = await stageAnkiChunk(
      TestDataSource,
      userId,
      { chunkIndex: 0, chunkTotal: 3, items: [note(1, '猫', 30, 9)], config: null, replace: true },
      enqueue,
    );
    // Stand in for the chunks that would reach the cap without uploading them all.
    await TestDataSource.query(
      `INSERT INTO "UserVocabularyImportChunk" (import_id, chunk_index, item_count, items) VALUES ($1, 1, $2, '[]')`,
      [first.importId, MAX_ANKI_IMPORT_ITEMS],
    );
    await expect(
      stageAnkiChunk(
        TestDataSource,
        userId,
        {
          importId: first.importId,
          chunkIndex: 2,
          chunkTotal: 3,
          items: [note(2, '犬', 3, 2)],
          config: null,
          replace: true,
        },
        enqueue,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'IMPORT_TOO_LARGE' });
    expect(enqueue).not.toHaveBeenCalled();
    expect(await chunkCount(first.importId)).toBe(0);
    expect((await getAnkiImportStatus(TestDataSource, userId, first.importId))?.status).toBe('failed');
    expect(await ankiSource()).toBeUndefined();
  });

  it('refuses a first chunk that declares more notes than the cap, before creating the import', async () => {
    const enqueue = vi.fn().mockResolvedValue(undefined);
    await expect(
      stageAnkiChunk(
        TestDataSource,
        userId,
        {
          totalItems: MAX_ANKI_IMPORT_ITEMS + 1,
          chunkIndex: 0,
          chunkTotal: 1,
          items: [note(1, '猫', 30, 9)],
          config: null,
          replace: true,
        },
        enqueue,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'IMPORT_TOO_LARGE' });
    const rows = await TestDataSource.query(`SELECT id FROM "UserVocabularyImport" WHERE user_id = $1`, [userId]);
    expect(rows).toHaveLength(0);
  });

  it('marks an import failed when its job reaches the dead letter queue, and leaves settled ones alone', async () => {
    const stage = (items: AnkiNoteItem[]) =>
      stageAnkiChunk(
        TestDataSource,
        userId,
        { chunkIndex: 0, chunkTotal: 1, items, config: null, replace: true },
        vi.fn().mockResolvedValue(undefined),
      );
    const lost = await stage([note(1, '猫', 30, 9)]);
    expect(await failLostAnkiImport(lost.importId, TestDataSource)).toBe(true);
    expect((await getAnkiImportStatus(TestDataSource, userId, lost.importId))?.status).toBe('failed');
    expect(await chunkCount(lost.importId)).toBe(0);

    const { importId: applied } = await runImport([[note(2, '犬', 3, 2)]]);
    expect(await failLostAnkiImport(applied, TestDataSource)).toBe(false);
    expect((await getAnkiImportStatus(TestDataSource, userId, applied))?.status).toBe('applied');
  });

  it('fails at boot only imports left processing for an hour', async () => {
    const stage = (items: AnkiNoteItem[]) =>
      stageAnkiChunk(
        TestDataSource,
        userId,
        { chunkIndex: 0, chunkTotal: 1, items, config: null, replace: true },
        vi.fn().mockResolvedValue(undefined),
      );
    const stale = await stage([note(1, '猫', 30, 9)]);
    const recent = await stage([note(2, '犬', 3, 2)]);
    await TestDataSource.query(
      `UPDATE "UserVocabularyImport" SET updated_at = now() - interval '61 minutes' WHERE id = $1`,
      [stale.importId],
    );
    await TestDataSource.query(
      `UPDATE "UserVocabularyImport" SET updated_at = now() - interval '30 minutes' WHERE id = $1`,
      [recent.importId],
    );

    expect(await failInterruptedAnkiImports(TestDataSource)).toBe(1);
    expect((await getAnkiImportStatus(TestDataSource, userId, stale.importId))?.status).toBe('failed');
    expect(await chunkCount(stale.importId)).toBe(0);
    expect((await getAnkiImportStatus(TestDataSource, userId, recent.importId))?.status).toBe('processing');
    expect(await chunkCount(recent.importId)).toBe(1);
  });
});
