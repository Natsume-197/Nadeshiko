import type { SlimToken } from '@app/models/Segment';
import type { StoredWord } from '@app/services/dictionary/identify';
import { lookupKeys } from '@app/services/dictionary/import/entries';
import {
  buildWordAttributionLookup,
  type WordAttributionLookup,
} from '@app/services/search/segmentDocument/wordAttribution';

/** One dictionary entry: its spellings with kanji, its readings, its JMdict tags and how often the corpus uses it. */
export function dictWord(id: number, kanji: string[], kana: string[], pos: string[], perMillion = 10): StoredWord {
  const form = (text: string, isKana: boolean, idx: number) => ({
    idx,
    text,
    kana: isKana,
    common: true,
    tags: [],
    applies_to_kanji: isKana ? ['*'] : [],
    active: true,
  });
  return {
    id,
    source: 'jmdict',
    common: true,
    active: true,
    jlpt: null,
    frequency: perMillion > 0 ? { rank: 100, perMillion } : null,
    forms: [
      ...kanji.map((text, i) => form(text, false, i)),
      ...kana.map((text, i) => form(text, true, kanji.length + i)),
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

export function dictLookup(words: StoredWord[]): WordAttributionLookup {
  const rows = words.flatMap((word) =>
    [...new Set(word.forms.flatMap((form) => lookupKeys(form.text)))].map((key) => ({ key, word_id: word.id })),
  );
  return buildWordAttributionLookup(words, rows);
}

type TokenSpec = [surface: string, rest?: Partial<SlimToken>];

/** A sentence and its tokens, with the offsets worked out from the surfaces. Punctuation and spaces are symbols. */
export function sentence(...specs: TokenSpec[]): { contentJa: string; tokens: SlimToken[] } {
  let at = 0;
  const tokens = specs.map(([s, rest]) => {
    const symbol = !/[\p{L}\p{N}]/u.test(s);
    const token = {
      s,
      d: s,
      r: '',
      b: at,
      e: at + s.length,
      p: symbol ? '補助記号' : '名詞',
      kind: symbol ? 'symbol' : 'word',
      ...rest,
    };
    at += s.length;
    return token;
  });
  return { contentJa: tokens.map(({ s }) => s).join(''), tokens };
}
