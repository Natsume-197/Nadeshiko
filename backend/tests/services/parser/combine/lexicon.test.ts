import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { InMemoryLexicon, loadLexicon } from '@app/services/parser/combine';
import { invalidateLexicon } from '@app/services/parser/combine/lexicon';
import { classMask, kanaAppliesTo, readingOfForm } from '@app/services/parser/combine/lexicon';

describe('InMemoryLexicon', () => {
  it('matches katakana against hiragana keys and keeps kanji as written', () => {
    const lexicon = new InMemoryLexicon(['うさぎ', '手に入る']);
    expect(lexicon.has('ウサギ')).toBe(true);
    expect(lexicon.has('うさぎ')).toBe(true);
    expect(lexicon.has('手に入る')).toBe(true);
    expect(lexicon.has('てにいる')).toBe(false);
  });

  it('answers class questions only for tagged keys', () => {
    const lexicon = new InMemoryLexicon(['です'], { exp: ['ですか'], prt: ['のに'] });
    expect(lexicon.has('ですか')).toBe(true);
    expect(lexicon.hasClass('ですか', 'exp')).toBe(true);
    expect(lexicon.hasClass('ですか', 'verb')).toBe(false);
    expect(lexicon.hasClass('です', 'exp')).toBe(false);
    expect(lexicon.hasClass('のに', 'prt')).toBe(true);
  });
});

describe('classMask', () => {
  it('follows FromJmDict: v* tags are verbs except vulg/vet/vidg', () => {
    const lexicon = new InMemoryLexicon([]);
    lexicon.add('手に入る', classMask(['exp', 'v5r']));
    lexicon.add('くそ', classMask(['n', 'vulg']));
    expect(lexicon.hasClass('手に入る', 'exp')).toBe(true);
    expect(lexicon.hasClass('手に入る', 'verb')).toBe(true);
    expect(lexicon.hasClass('くそ', 'verb')).toBe(false);
    expect(lexicon.has('くそ')).toBe(true);
  });
});

describe('readingsOf and formReading', () => {
  // 気に入る (1221740) and 何か (1188270) as JMdict lists them.
  const lexicon = new InMemoryLexicon([]);
  lexicon.addWord(
    1221740,
    [
      { text: '気に入る', kana: false },
      { text: '気にいる', kana: false },
      { text: 'きにいる', kana: true, appliesTo: ['*'] },
    ],
    { common: true },
  );
  lexicon.addWord(
    1188270,
    [
      { text: '何か', kana: false },
      { text: 'なにか', kana: true, appliesTo: ['*'] },
      { text: 'なんか', kana: true, appliesTo: ['*'] },
    ],
    { common: true, keepForms: true },
  );

  it('lists each word spelled with a kanji form, with the readings that apply to it', () => {
    expect(lexicon.readingsOf('気に入る')).toEqual([{ id: 1221740, common: true, kana: ['きにいる'] }]);
    expect(lexicon.readingsOf('何か')[0]?.kana).toEqual(['なにか', 'なんか']);
    expect(lexicon.readingsOf('きにいる')).toEqual([]);
  });

  it('reads a pinned form: kana as itself, kanji as its first reading', () => {
    expect(lexicon.formReading(1188270, 2)).toBe('なんか');
    expect(lexicon.formReading(1188270, 0)).toBe('なにか');
    expect(lexicon.formReading(1188270)).toBe('なにか');
    expect(lexicon.formReading(1221740)).toBeUndefined();
  });

  it('keeps a reading restricted to other spellings off a kanji form', () => {
    expect(
      readingOfForm(
        [
          { text: '一月', kana: false },
          { text: 'ひと月', kana: false },
          { text: 'ひとつき', kana: true, appliesTo: ['*'] },
          { text: 'いちげつ', kana: true, appliesTo: ['一月'] },
        ],
        1,
      ),
    ).toBe('ひとつき');
  });

  it('packs the same restricted reading onto only the spellings it applies to', () => {
    const restricted = new InMemoryLexicon([]);
    restricted.addWord(100, [
      { text: '一月', kana: false },
      { text: 'ひと月', kana: false },
      { text: 'ひとつき', kana: true, appliesTo: ['*'] },
      { text: 'いちげつ', kana: true, appliesTo: ['一月'] },
    ]);
    expect(restricted.readingsOf('ひと月')[0]?.kana).toEqual(['ひとつき']);
    expect(restricted.readingsOf('一月')[0]?.kana).toEqual(['ひとつき', 'いちげつ']);
    expect(kanaAppliesTo({ appliesTo: ['一月'] }, 'ひと月')).toBe(false);
    expect(kanaAppliesTo({ appliesTo: ['一月'] }, '一月')).toBe(true);
  });
});

describe('loadLexicon', () => {
  it('reads every active JMdict key with its classes and flags and every kanji-spelled word, once per data source', async () => {
    const query = vi.fn(async (sql: string) =>
      sql.includes('dict.collocation')
        ? [{ noun: 'ピアノ', particle: 'を', verb_kana: 'ひく', verb: '弾く' }]
        : sql.includes('ORDER BY w.id LIMIT')
          ? [{ id: 1307230 }]
          : sql.includes('dict.frequency')
            ? [{ key: 'する' }]
            : sql.includes("'uk'")
              ? [{ key: 'うさぎ', kana: true, common: true }]
              : sql.includes('json_agg')
                ? [
                    {
                      id: 1307230,
                      common: true,
                      forms: [
                        ['４時', false, []],
                        ['四時', false, []],
                        ['よじ', true, ['*']],
                      ],
                    },
                  ]
                : [
                    { key: '手に入る', pos: ['exp', 'v5r'] },
                    { key: 'ウサギ', pos: ['n'] },
                    { key: '何', pos: null },
                  ],
    );
    const dataSource = { query } as unknown as DataSource;
    const lexicon = await loadLexicon(dataSource);
    expect(await loadLexicon(dataSource)).toBe(lexicon);
    expect(query).toHaveBeenCalledTimes(7);
    expect(query.mock.calls.some(([sql]) => String(sql).includes("w.source = 'jmdict' AND w.active"))).toBe(true);
    expect(lexicon.hasClass('手に入る', 'exp')).toBe(true);
    expect(lexicon.has('うさぎ')).toBe(true);
    expect(lexicon.has('何')).toBe(true);
    // Kana-written and common spellings carry their flags.
    expect(lexicon.hasClass('ウサギ', 'kana')).toBe(true);
    expect(lexicon.hasClass('うさぎ', 'common')).toBe(true);
    expect(lexicon.hasClass('何', 'kana')).toBe(false);
    expect(lexicon.readingsOf('四時')[0]?.kana).toEqual(['よじ']);
    // A pinned word (四時 is an hour pin) keeps its forms.
    expect(lexicon.formReading(1307230, 1)).toBe('よじ');
    // Nouns and mined collocations.
    expect(lexicon.hasClass('ウサギ', 'noun')).toBe(true);
    expect(lexicon.collocation('ピアノ', 'を', 'ひく')).toBe('弾く');
    expect(lexicon.collocation('ピアノ', 'が', 'ひく')).toBeUndefined();
    expect(lexicon.hasClass('する', 'usual-kana')).toBe(true);
    expect(lexicon.hasClass('ひく', 'usual-kana')).toBe(false);
    expect(query.mock.calls.some(([sql]) => String(sql).includes("source = 'corpus' DESC"))).toBe(true);
  });
});

describe('reading it in slices', () => {
  it('asks for a slice of words at a time and joins what they say of the same spelling', async () => {
    const ids = Array.from({ length: 5_001 }, (_, index) => index + 1);
    const slices: unknown[][] = [];
    const query = vi.fn(async (sql: string, parameters: number[] = []) => {
      if (sql.includes('dict.source')) return [{ version: 'v1' }];
      const [after = 0, last = 0] = parameters;
      if (sql.includes('ORDER BY w.id LIMIT'))
        return ids
          .filter((id) => id > after)
          .slice(0, last)
          .map((id) => ({ id }));
      if (sql.includes('json_agg'))
        return [
          {
            id: last,
            common: after > 0,
            forms: [
              ['生', false, []],
              [after > 0 ? 'なま' : 'せい', true, ['*']],
            ],
          },
        ];
      if (sql.includes('dict.lookup')) {
        slices.push(parameters);
        return [{ key: '生', pos: [after > 0 ? 'exp' : 'n'] }];
      }
      return [];
    });
    const lexicon = await loadLexicon({ query } as unknown as DataSource);
    expect(slices).toEqual([
      [0, 5_000],
      [5_000, 5_001],
    ]);
    expect(lexicon.hasClass('生', 'noun') && lexicon.hasClass('生', 'exp')).toBe(true);
    expect(lexicon.readingsOf('生')).toEqual([
      { id: 5_000, common: false, kana: ['せい'] },
      { id: 5_001, common: true, kana: ['なま'] },
    ]);
  });
});

describe('invalidateLexicon', () => {
  it('re-reads the lexicon in the background after an import, serving the old copy until the new one lands', async () => {
    let round = 0;
    const query = vi.fn(async (sql: string) =>
      sql.includes('ORDER BY w.id LIMIT')
        ? [{ id: 1 }]
        : sql.includes('json_agg') ||
            sql.includes('dict.collocation') ||
            sql.includes('dict.frequency') ||
            sql.includes("'uk'")
          ? []
          : [{ key: round === 0 ? '古い' : '新しい', pos: ['n'] }],
    );
    const dataSource = { query } as unknown as DataSource;
    const first = await loadLexicon(dataSource);
    expect(first.has('古い')).toBe(true);

    round = 1;
    invalidateLexicon(dataSource);
    // The call that notices the invalidation still gets the old copy, and starts the re-read.
    expect(await loadLexicon(dataSource)).toBe(first);
    await vi.waitFor(async () => expect((await loadLexicon(dataSource)).has('新しい')).toBe(true));
    expect(query).toHaveBeenCalledTimes(14);
  });
});

describe('daily check', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads the dictionary again after a day only when it changed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const day = 24 * 60 * 60 * 1000 + 1;
    let version = 'v1';
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('dict.source')) return [{ version }];
      if (sql.includes('ORDER BY w.id LIMIT')) return [{ id: 1 }];
      if (/json_agg|dict\.collocation|dict\.frequency|'uk'/.test(sql)) return [];
      return [{ key: version === 'v1' ? '古い' : '新しい', pos: ['n'] }];
    });
    const dataSource = { query } as unknown as DataSource;
    const first = await loadLexicon(dataSource);
    expect(query).toHaveBeenCalledTimes(7);

    vi.setSystemTime(Date.now() + day);
    expect(await loadLexicon(dataSource)).toBe(first);
    await new Promise((resolve) => setImmediate(resolve));
    expect(await loadLexicon(dataSource)).toBe(first);
    // Only the version was asked for.
    expect(query).toHaveBeenCalledTimes(8);

    version = 'v2';
    vi.setSystemTime(Date.now() + day);
    expect(await loadLexicon(dataSource)).toBe(first);
    await vi.waitFor(async () => expect((await loadLexicon(dataSource)).has('新しい')).toBe(true));
    expect(query).toHaveBeenCalledTimes(15);
  });
});
