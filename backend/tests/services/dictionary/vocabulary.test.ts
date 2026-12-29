import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  glossSummary,
  headwordSql,
  jlptVocabulary,
  jlptVocabularyCounts,
  wordSummaries,
  writtenSql,
} from '@app/services/dictionary/vocabulary';

setupTestSuite();

interface SeedWord {
  id: number;
  level: number;
  forms: Array<{ text: string; kana?: boolean; common?: boolean; appliesToKanji?: string[]; tags?: string[] }>;
  en?: string[];
  es?: string[];
  usuallyKana?: boolean;
  rank?: number;
  furigana?: Array<{ text: string; ruby?: string }>;
}

async function seedWord({ id, level, forms, en = [], es = [], usuallyKana = false, rank, furigana }: SeedWord) {
  await TestDataSource.query(`INSERT INTO dict.word (id, source) VALUES ($1, 'jmdict')`, [id]);
  await TestDataSource.query(`INSERT INTO dict.jlpt (word_id, level) VALUES ($1, $2)`, [id, level]);
  for (const [idx, form] of forms.entries()) {
    await TestDataSource.query(
      `INSERT INTO dict.form (word_id, idx, text, kana, common, applies_to_kanji, tags)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, idx, form.text, form.kana ?? false, form.common ?? false, form.appliesToKanji ?? [], form.tags ?? []],
    );
  }
  for (const [lang, glosses] of [
    ['eng', en],
    ['spa', es],
  ] as const) {
    if (glosses.length === 0) continue;
    await TestDataSource.query(
      `INSERT INTO dict.sense (word_id, idx, lang, glosses, misc) VALUES ($1, $2, $3, $4, $5)`,
      [
        id,
        lang === 'eng' ? 0 : 1,
        lang,
        JSON.stringify(glosses.map((text) => ({ text, type: null }))),
        usuallyKana && lang === 'eng' ? ['uk'] : [],
      ],
    );
  }
  if (rank !== undefined) {
    await TestDataSource.query(`INSERT INTO dict.frequency (word_id, count, per_million, rank) VALUES ($1, 1, 1, $2)`, [
      id,
      rank,
    ]);
  }
  if (furigana) {
    const written = forms.find((form) => !form.kana && form.common)?.text ?? forms.find((form) => !form.kana)?.text;
    const reading = forms.find((form) => form.kana)?.text;
    await TestDataSource.query(
      `INSERT INTO dict.furigana (text, reading, source, segments) VALUES ($1, $2, 'jmdict-furigana', $3)`,
      [written, reading, JSON.stringify(furigana)],
    );
  }
}

beforeEach(async () => {
  await seedWord({
    id: 1,
    level: 5,
    forms: [
      { text: '言う', common: true },
      { text: 'いう', kana: true, common: true },
    ],
    en: ['to say', 'to call', 'to tell', 'to speak'],
    es: ['decir', 'contar', 'decir'],
    rank: 3,
    furigana: [{ text: '言', ruby: 'い' }, { text: 'う' }],
  });
  await seedWord({
    id: 2,
    level: 5,
    forms: [{ text: '為る' }, { text: 'する', kana: true, common: true }],
    en: ['to do'],
    usuallyKana: true,
    rank: 1,
  });
  await seedWord({
    id: 3,
    level: 5,
    forms: [{ text: 'あそこ', kana: true, common: true }],
    en: ['over there'],
  });
  await seedWord({
    id: 4,
    level: 5,
    // The rarer spelling first: the common one is shown.
    forms: [{ text: '御飯' }, { text: 'ご飯', common: true }, { text: 'ごはん', kana: true, common: true }],
    en: ['cooked rice', 'meal'],
    rank: 50,
  });
  await seedWord({ id: 5, level: 4, forms: [{ text: '会議' }, { text: 'かいぎ', kana: true }], en: ['meeting'] });
});

describe('jlptVocabulary', () => {
  it('lists a level, most frequent first and unranked words last', async () => {
    const words = await jlptVocabulary(TestDataSource, 5, 'en');

    expect(words.map((word) => word.headword)).toEqual(['する', '言う', 'ご飯', 'あそこ']);
  });

  it('shows kana for usually-kana words and kana-only words, with no reading or furigana', async () => {
    const words = await jlptVocabulary(TestDataSource, 5, 'en');

    expect(words[0]).toEqual({
      id: 'jmdict:2',
      headword: 'する',
      reading: null,
      furigana: null,
      gloss: 'to do',
      frequency: 1,
    });
    expect(words[3]).toMatchObject({ headword: 'あそこ', reading: null, frequency: null });
  });

  it('gives kanji words their reading, furigana and first three glosses', async () => {
    const [, say] = await jlptVocabulary(TestDataSource, 5, 'en');

    expect(say).toEqual({
      id: 'jmdict:1',
      headword: '言う',
      reading: 'いう',
      furigana: [{ text: '言', ruby: 'い' }, { text: 'う' }],
      gloss: 'to say; to call; to tell',
      frequency: 3,
    });
  });

  it('uses Spanish meanings when there are some, English otherwise', async () => {
    const words = await jlptVocabulary(TestDataSource, 5, 'es');

    expect(words.find((word) => word.headword === '言う')?.gloss).toBe('decir; contar');
    expect(words.find((word) => word.headword === 'する')?.gloss).toBe('to do');
  });

  it('keeps each level apart', async () => {
    const words = await jlptVocabulary(TestDataSource, 4, 'en');

    expect(words.map((word) => word.headword)).toEqual(['会議']);
  });
});

describe('wordSummaries', () => {
  const shown = async (id: number) => {
    const [word] = await wordSummaries(TestDataSource, [id], 'en');
    return [word?.headword, word?.reading];
  };

  it('does not show the kanji that JMdict has only to be searched', async () => {
    await seedWord({
      id: 6,
      level: 5,
      forms: [
        { text: '咖哩', tags: ['sK'] },
        { text: 'カレー', kana: true, common: true },
      ],
    });
    await seedWord({
      id: 7,
      level: 5,
      forms: [
        { text: '珈琲屋', tags: ['sK'] },
        { text: 'コーヒー屋', common: true },
        { text: 'コーヒーや', kana: true },
      ],
    });
    expect(await shown(6)).toEqual(['カレー', null]);
    expect(await shown(7)).toEqual(['コーヒー屋', 'コーヒーや']);
    // Where a list tells words apart, the kanji of one that is usually in kana are of use.
    const asked = `SELECT ${headwordSql('w.id')} AS card, ${writtenSql('w.id')} AS list
                     FROM dict.word w WHERE w.id IN (2, 6, 7) ORDER BY w.id`;
    expect(await TestDataSource.query(asked)).toEqual([
      { card: 'する', list: '為る' },
      { card: 'カレー', list: 'カレー' },
      { card: 'コーヒー屋', list: 'コーヒー屋' },
    ]);
  });

  it('reads 四 and 七 as they are said', async () => {
    for (const [id, kanji, ...kana] of [
      [1579470, '四', 'し', 'よん', 'よ'],
      [1319210, '七', 'しち', 'なな', 'な'],
    ] as const) {
      const forms = kana.map((text) => ({ text, kana: true, common: text !== 'な' && text !== 'よ' }));
      await seedWord({ id, level: 5, forms: [{ text: kanji, common: true }, ...forms] });
      expect(await shown(id)).toEqual([kanji, kana[1]]);
    }
  });
});

describe('jlptVocabularyCounts', () => {
  it('counts the words of each level, N5 first', async () => {
    expect(await jlptVocabularyCounts(TestDataSource)).toEqual([
      { level: 5, count: 4 },
      { level: 4, count: 1 },
    ]);
  });
});

describe('glossSummary', () => {
  it('drops repeats and blanks and keeps three', () => {
    expect(
      glossSummary([{ text: 'a' }, { text: ' a ' }, { text: '' }, { text: 'b' }, { text: 'c' }, { text: 'd' }]),
    ).toBe('a; b; c');
    expect(glossSummary(null)).toBeNull();
    expect(glossSummary([])).toBeNull();
  });
});
