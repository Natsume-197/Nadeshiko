import { BASIC_GRAMMAR, withoutParts } from '@brigadasos/nadeshiko-shared/grammarPanel';
import type { GrammarPoint } from './loadPoints';
import type { GrammarMatch } from './matcher';

/*
 * How often the grammar a reader opens on a sentence is wrong. The pilot (`grammarPilot.ts`) grades one rule at a time
 * and asks whether the form is there; this grades whole sentences and asks whether each line the reader sees, meaning
 * included, is true of that sentence. `bin/grammarReview.ts` writes the sheet, someone fills `right`, and the same
 * script reads it back.
 */

export interface ReviewSentence {
  publicId: string;
  text: string;
  translation: string;
  matches: readonly GrammarMatch[];
}

const COLUMNS = ['sentence_id', 'sentence', 'translation', 'point', 'meaning', 'level', 'listed', 'slug', 'right'];

const cell = (text: string) => text.replace(/\s+/g, ' ').trim();

/** One tab-separated row per point of each sentence, as the panel lists them: the match in 【】 and `right` empty. */
export function reviewSheet(sentences: readonly ReviewSentence[], points: readonly GrammarPoint[]): string {
  // 〜ている ① and ② are one line in the panel, so the point they search as speaks for both.
  const bySlug = new Map(points.map((point) => [point.slug, point]));
  const senses = (slug: string) => points.filter((point) => point.lesson && point.searchAs === slug);
  const rows = sentences.flatMap(({ publicId, text, translation, matches }) =>
    withoutParts(matches.filter((match) => bySlug.get(match.slug)?.search)).map(({ slug, b, e }) => {
      const point = bySlug.get(slug) as GrammarPoint;
      const meaning = senses(slug).map((sense) => sense.meaning);
      return [
        publicId,
        `${text.slice(0, b)}【${text.slice(b, e)}】${text.slice(e)}`,
        translation,
        point.pattern,
        meaning.length ? meaning.join('; ') : point.meaning,
        point.level,
        BASIC_GRAMMAR.has(slug) ? 'basic' : 'first',
        slug,
        '',
      ];
    }),
  );
  return `${[COLUMNS, ...rows].map((row) => row.map(cell).join('\t')).join('\n')}\n`;
}

export interface Share {
  right: number;
  graded: number;
}

export interface ReviewScore {
  /** Lines shown when the panel opens, and those behind the basics button. */
  first: Share;
  basic: Share;
  /** Sentences whose first lines are all graded, and those of them with no wrong one. */
  sentences: Share;
  /** Points with a wrong line, worst first. */
  points: (Share & { slug: string })[];
}

const YES = new Set(['y', 'yes', 's', 'si', 'sí', '1', 'true']);
const NO = new Set(['n', 'no', '0', 'false']);

/** Read a graded sheet. Rows left empty, or graded with anything but yes or no, are not counted. */
export function scoreReview(sheet: string): ReviewScore {
  const [header = '', ...lines] = sheet.replace(/^\uFEFF/, '').split(/\r?\n/);
  const names = header.split('\t').map((name) => name.trim());
  for (const name of ['sentence_id', 'listed', 'slug', 'right']) {
    if (!names.includes(name)) throw new Error(`The sheet has no "${name}" column`);
  }
  const first: Share = { right: 0, graded: 0 };
  const basic: Share = { right: 0, graded: 0 };
  const points = new Map<string, Share>();
  const sentences = new Map<string, boolean | null>();
  for (const line of lines) {
    if (!line.trim()) continue;
    const row = Object.fromEntries(line.split('\t').map((value, i) => [names[i], value.trim()]));
    const verdict = (row.right ?? '').toLowerCase();
    const right = YES.has(verdict) ? true : NO.has(verdict) ? false : null;
    const id = row.sentence_id ?? '';
    if (row.listed === 'first') {
      const before = sentences.get(id);
      sentences.set(id, before === null || right === null ? null : (before ?? true) && right);
    }
    if (right === null) continue;
    const slug = row.slug ?? '';
    const point = points.get(slug) ?? { right: 0, graded: 0 };
    points.set(slug, point);
    for (const share of [row.listed === 'basic' ? basic : first, point]) {
      share.graded++;
      if (right) share.right++;
    }
  }
  const complete = [...sentences.values()].filter((value) => value !== null);
  return {
    first,
    basic,
    sentences: { right: complete.filter(Boolean).length, graded: complete.length },
    points: [...points]
      .map(([slug, share]) => ({ slug, ...share }))
      .filter((point) => point.right < point.graded)
      .sort((a, b) => a.right / a.graded - b.right / b.graded || b.graded - a.graded),
  };
}

/** The share as a percentage with its 95 % Wilson interval: a small sample must not read as certainty. */
export function describeShare({ right, graded }: Share): string {
  if (graded === 0) return 'nothing graded';
  const z2 = 1.96 ** 2;
  const p = right / graded;
  const centre = p + z2 / (2 * graded);
  const margin = 1.96 * Math.sqrt((p * (1 - p) + z2 / (4 * graded)) / graded);
  const bound = (value: number) => ((100 * value) / (1 + z2 / graded)).toFixed(1);
  return `${right} of ${graded} (${(100 * p).toFixed(1)} %, 95 % between ${bound(centre - margin)} and ${bound(centre + margin)})`;
}
