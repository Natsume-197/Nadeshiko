import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { buildGlossTerms } from '@app/services/dictionary/glossTerms';
import { reverseLookup } from '@app/services/dictionary/reverse';

setupTestSuite();

/** One JMdict word with a kanji spelling, its reading and English senses. */
async function word(id: number, kanji: string, kana: string, common: boolean, ...senses: string[][]): Promise<void> {
  await TestDataSource.query(`INSERT INTO dict.word (id, source, common) VALUES ($1, 'jmdict', $2)`, [id, common]);
  await TestDataSource.query(
    `INSERT INTO dict.form (word_id, idx, text, kana, common) VALUES ($1, 0, $2, false, $4), ($1, 1, $3, true, $4)`,
    [id, kanji, kana, common],
  );
  for (const [idx, glosses] of senses.entries()) {
    await TestDataSource.query(
      `INSERT INTO dict.sense (word_id, idx, lang, pos, glosses) VALUES ($1, $2, 'eng', '{v1}', $3::jsonb)`,
      [id, idx, JSON.stringify(glosses.map((text) => ({ text, type: null })))],
    );
  }
}

describe('reverseLookup', () => {
  beforeEach(async () => {
    // Trimmed from JMdict (EDRDG, CC BY-SA 4.0).
    await word(1358280, '食べる', 'たべる', true, ['to eat'], ['to live on (e.g. a salary)']);
    await word(1328400, '食す', 'しょくす', false, ['to eat']);
    await word(1467640, '猫', 'ねこ', true, ['cat (esp. the domestic cat, Felis catus)']);
    await word(9000001, '猫猫', 'きゃっつ', false, ['Cats (musical)', 'cats']);
    await buildGlossTerms(TestDataSource);
  });

  it('finds the Japanese words for an English meaning, best first, as card candidates', async () => {
    const candidates = await reverseLookup(TestDataSource, 'to eat', 'en');
    expect(candidates.map((candidate) => candidate.headword)).toEqual(['食べる', '食す']);
    expect(candidates[0]?.reading).toBe('タベル');
  });

  it('prefers the singular meaning for a plural query', async () => {
    const candidates = await reverseLookup(TestDataSource, 'cats', 'en');
    expect(candidates[0]?.headword).toBe('猫');
  });

  it('leaves out words far below the best, but never a meaning that is the search', async () => {
    await word(9000002, '泳ぐ', 'およぐ', true, ['to swim']);
    await word(9000003, '一泳ぎ', 'ひとおよぎ', false, ['swim']);
    await word(9000004, '水泳', 'すいえい', false, ['swimming', 'swim']);
    await word(9000005, '一か八か', 'いちかばちか', false, ['sink or swim']);
    await word(9000006, '泳がす', 'およがす', false, ['to let swim']);
    await buildGlossTerms(TestDataSource);
    const candidates = await reverseLookup(TestDataSource, 'swim', 'en');
    expect(candidates.map((candidate) => candidate.headword)).toEqual(['泳ぐ', '一泳ぎ', '水泳']);
  });

  it('answers nothing for Japanese text or a word no meaning has', async () => {
    expect(await reverseLookup(TestDataSource, '食べる', 'en')).toEqual([]);
    expect(await reverseLookup(TestDataSource, 'xyzzy', 'en')).toEqual([]);
  });
});
