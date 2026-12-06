import { describe, expect, it } from 'vitest';
import type { StoredWord } from '@app/services/dictionary/identify';
import { buildWordAttributionLookup } from '@app/services/search/segmentDocument/wordAttribution';
import {
  cleanAnkiFieldValue,
  matchAnkiItems,
  parseJitenExportJson,
  parseTextVocabularyLines,
} from '@app/services/vocabulary/importers';
import { VOCAB_STATE } from '@app/services/vocabulary/types';

function makeWord(id: number, kanji: string, kana: string, pos: string[], perMillion = 100): StoredWord {
  return {
    id,
    source: 'jmdict',
    common: true,
    active: true,
    jlpt: null,
    frequency: { rank: 100, perMillion },
    forms: [
      { idx: 0, text: kanji, kana: false, common: true, tags: [], applies_to_kanji: [], active: true },
      { idx: 1, text: kana, kana: true, common: true, tags: [], applies_to_kanji: ['*'], active: true },
    ],
    senses: [
      {
        idx: 0,
        lang: 'eng',
        pos,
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

describe('vocabulary importers', () => {
  it('parses Jiten JSON export and deduplicates multiple readings per ent_seq', () => {
    const entries = parseJitenExportJson(
      [
        { wordId: 1358280, states: ['Young'] },
        { wordId: 1358280, states: ['Mastered'] },
        { wordId: 1529560, states: ['Blacklisted'] },
        { wordId: 1196010, state: 'Learning' },
      ],
      10_000,
    );

    expect(entries).toEqual([
      { wordId: 1196010, state: VOCAB_STATE.LEARNING, observedAtMs: 10_000 },
      { wordId: 1358280, state: VOCAB_STATE.KNOWN, observedAtMs: 10_000 },
      { wordId: 1529560, state: VOCAB_STATE.IGNORED, observedAtMs: 10_000 },
    ]);
  });

  it('cleans Anki furigana brackets, ruby HTML, and extracts bold/cloze targets from sentences', () => {
    expect(cleanAnkiFieldValue('食[た]べる')).toEqual({ cleaned: '食べる', extractedFromSentence: false });
    expect(cleanAnkiFieldValue('<ruby>矛盾<rt>むじゅん</rt></ruby>')).toEqual({
      cleaned: '矛盾',
      extractedFromSentence: false,
    });
    expect(cleanAnkiFieldValue('彼は些細な<b>矛盾</b>も見逃さなかった。')).toEqual({
      cleaned: '矛盾',
      extractedFromSentence: true,
    });
    expect(cleanAnkiFieldValue('毎日{{c1::食べる::to eat}}のが好きです。')).toEqual({
      cleaned: '食べる',
      extractedFromSentence: true,
    });
  });

  it('matches Anki cards with reading disambiguation, aliases, and classifies unmatched reasons', () => {
    const lookup = buildWordAttributionLookup(
      [
        makeWord(1358280, '食べる', 'たべる', ['v1'], 300),
        makeWord(1196010, '開く', 'ひらく', ['v5k'], 120),
        makeWord(1196020, '開く', 'あく', ['v5k'], 120),
      ],
      [
        { key: '食べる', word_id: 1358280 },
        { key: '開く', word_id: 1196010 },
        { key: '開く', word_id: 1196020 },
      ],
    );

    const aliases = new Map<string, number | null>([
      ['custom-alias', 1358280],
      ['grammar-note', null],
    ]);

    const res = matchAnkiItems(
      [
        { noteId: 1, rawWord: '食[た]べる', intervalDays: 45, reps: 10 },
        { noteId: 2, rawWord: '開く', rawReading: 'ひらく', intervalDays: 5, reps: 2 },
        { noteId: 3, rawWord: '開く', intervalDays: 30, reps: 8 }, // no reading -> ambiguous!
        { noteId: 4, rawWord: 'custom-alias', intervalDays: 30, reps: 5 },
        { noteId: 5, rawWord: 'grammar-note', intervalDays: 30, reps: 5 },
        { noteId: 6, rawWord: 'new-unseen', intervalDays: 0, reps: 0 }, // new -> skipped
        { noteId: 7, rawWord: 'これはとても長いマークのない日本語の文です。', intervalDays: 30, reps: 4 },
        { noteId: 8, rawWord: 'EnglishOnly', intervalDays: 30, reps: 4 },
        { noteId: 9, rawWord: '謎のスラング語', intervalDays: 30, reps: 4 },
      ],
      lookup,
      aliases,
      { nowMs: 5_000 },
    );

    expect(res.matched).toEqual([
      { wordId: 1196010, state: VOCAB_STATE.LEARNING, observedAtMs: 5_000 },
      { wordId: 1358280, state: VOCAB_STATE.KNOWN, observedAtMs: 5_000 },
    ]);
    expect(res.ambiguous.map((a) => a.noteId)).toEqual([3]);
    expect(res.unmatched.map((u) => [u.noteId, u.reason])).toEqual([
      [7, 'sentence'],
      [8, 'non_word'],
      [9, 'not_in_dict'],
    ]);
    expect(res.skipped).toBe(2); // grammar-note + new-unseen
  });

  it('parses plain text, TSV, CSV, and Anki .txt exports into matchable items', () => {
    const raw = [
      '#separator:tab',
      '#html:true',
      '食べる\tたべる\tto eat',
      '"卒業",そつぎょう,graduation',
      '図書館',
      '',
    ].join('\n');

    const items = parseTextVocabularyLines(raw, 'known');
    expect(items).toEqual([
      { noteId: 3, rawWord: '食べる', rawReading: 'たべる', intervalDays: 30, reps: 1, suspended: false },
      { noteId: 4, rawWord: '卒業', rawReading: 'そつぎょう', intervalDays: 30, reps: 1, suspended: false },
      { noteId: 5, rawWord: '図書館', rawReading: undefined, intervalDays: 30, reps: 1, suspended: false },
    ]);
  });
});
