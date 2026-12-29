import type { estypes } from '@elastic/elasticsearch';
import type { SlimToken } from '@app/models/Segment';
import { hasKanji, toHiragana } from '@app/services/dictionary/import/entries';
import { UNUSUAL } from '@app/services/dictionary/jmdictTags';
import { usuallyKanaSql } from '@app/services/dictionary/vocabulary';

/**
 * Numbers, and what is said on its own (はい, ありがとう, すみません), are not vocabulary to count in a sentence, so no
 * scene has them in its `wordIds`. They are looked for as they are written, and the tokens of each sentence say whether
 * it is them.
 */
export interface UncountedWord {
  /** A number is hardly ever alone: 三年, 百円. */
  isNumber: boolean;
  /** A set phrase, which the parser can take for a form of a verb: すみません, ください. */
  isPhrase: boolean;
  /** Its spellings, the usual first. Only in kana when that is how it is written: 今晩は is 'tonight' too. */
  forms: string[];
  /** A number in English: three, 3. */
  meanings: string[];
}

/** The ones of these words that are like that. */
export async function uncountedWords(
  db: { query: (sql: string, params: unknown[]) => Promise<unknown> },
  wordIds: readonly number[],
): Promise<Map<number, UncountedWord>> {
  const rows = (await db.query(
    `SELECT w.id, said.pos,
            (SELECT array_agg(f.text ORDER BY f.common DESC, f.kana, f.idx) FROM dict.form f
              WHERE f.word_id = w.id AND f.active AND NOT f.tags && $2::text[]
                AND (f.kana OR NOT ${usuallyKanaSql('w.id')})) AS forms,
            (SELECT s.glosses FROM dict.sense s
              WHERE s.word_id = w.id AND s.lang = 'eng' ORDER BY s.idx LIMIT 1) AS glosses
       FROM dict.word w
       CROSS JOIN LATERAL (SELECT array_agg(tag) AS pos FROM dict.sense s CROSS JOIN LATERAL unnest(s.pos) AS tag
                            WHERE s.word_id = w.id AND s.lang = 'eng') said
      WHERE w.id = ANY($1::int[]) AND said.pos && '{num,int,exp}'`,
    [wordIds, UNUSUAL],
  )) as Array<{ id: number; pos: string[]; forms: string[] | null; glosses: Array<{ text: string }> | null }>;
  return new Map(
    rows.map(({ id, pos, forms, glosses }) => {
      const written = (forms ?? []).map((form) => form.normalize('NFKC'));
      return [
        id,
        {
          isNumber: pos.includes('num'),
          isPhrase: pos.includes('exp'),
          forms: written,
          meanings: [...(glosses ?? []).map(({ text }) => text), ...written.filter((form) => /^\d+$/.test(form))],
        },
      ];
    }),
  );
}

const kanjiOf = ({ forms }: UncountedWord): string => forms.find(hasKanji) ?? forms[0] ?? '';

/** The sentences that may say it. For a number the translation has to say it too, or 千 finds a girl called 千棘. */
export function sayingUncounted(word: UncountedWord, reading?: string): estypes.QueryDslQueryContainer[] {
  if (!word.isNumber) {
    const forms = word.forms.filter((form) => !reading || hasKanji(form) || toHiragana(form) === reading);
    return [{ terms: { wordSurfaces: forms } }];
  }
  return [
    { match_phrase: { textJa: kanjiOf(word) } },
    {
      bool: {
        should: word.meanings.map((text) => ({ match_phrase: { textEn: text } })),
        minimum_should_match: 1,
      },
    },
  ];
}

type Token = Pick<SlimToken, 's' | 'r' | 'b' | 'e' | 'kind' | 'pt' | 'posLabel'>;

const isNumeral = ({ kind, posLabel }: Token): boolean => kind === 'counter' || posLabel === 'Numeric';

/** Which of these tokens are it, read as its card says: 四 is よん in 四回, and not in 四人. */
export function tokensOfUncounted(tokens: readonly Token[], word: UncountedWord, reading = ''): number[] {
  const kanji = kanjiOf(word);
  return tokens.flatMap((token, index) => {
    const read = toHiragana(token.r);
    const isIt = word.isNumber
      ? isNumeral(token) && token.s.includes(kanji) && read.includes(reading)
      : word.forms.includes(token.s.normalize('NFKC')) &&
        (!reading || read === reading) &&
        (word.isPhrase || token.pt === 'intj');
    return isIt ? [index] : [];
  });
}

/** Whether the parser left it apart from the word it counts, and so guessed how it is read: 四年間 is よねんかん. */
export const isGuess = (tokens: readonly Token[], word: UncountedWord, saying: readonly number[]): boolean =>
  word.isNumber &&
  saying.every((index) => {
    const [token, next] = [tokens[index], tokens[index + 1]];
    return token?.s === kanjiOf(word) && next?.b === token.e && (next.pt === 'noun' || next.pt === 'suf');
  });
