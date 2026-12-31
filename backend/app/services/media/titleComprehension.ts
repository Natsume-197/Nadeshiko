import type { EpisodeComprehensionStats } from '@app/services/search/SegmentDocument';
import type { TitleCorpus } from './titleInsights';

/**
 * One reader's comprehension of a title, counted from the title's sentences held in memory (`titleCorpus`) instead of
 * a `scripted_metric` over the index. The rules are those of `buildMediaComprehensionAgg`: a sentence with no
 * countable word (none, or all ignored) is not rated; one with no unknown word is i+0, one is i+1, two is i+2; the
 * word figures count each sentence's distinct words, and the unique figures each word once per title.
 */

/** What the reader's counts add up to, for the title or one episode. */
interface Tally {
  i0: number;
  i1: number;
  i2: number;
  rated: number;
  knownWords: number;
  words: number;
  uniqueKnown: Set<number>;
  unique: Set<number>;
}

const emptyTally = (): Tally => ({
  i0: 0,
  i1: 0,
  i2: 0,
  rated: 0,
  knownWords: 0,
  words: 0,
  uniqueKnown: new Set(),
  unique: new Set(),
});

/** Counts per episode (index into `corpus.episodes`) and for the whole title, in one pass over the sentences. */
function tally(corpus: TitleCorpus, known: ReadonlySet<number>, ignored: ReadonlySet<number>) {
  const title = emptyTally();
  const episodes = corpus.episodes.map(() => emptyTally());
  const { sentenceEpisodes, offsets, ids } = corpus;
  for (let s = 0; s < sentenceEpisodes.length; s++) {
    const episode = episodes[sentenceEpisodes[s] ?? 0];
    if (!episode) continue;
    let rated = 0;
    let knownHits = 0;
    for (let i = offsets[s] ?? 0; i < (offsets[s + 1] ?? 0); i++) {
      const id = ids[i] ?? 0;
      if (ignored.has(id)) continue;
      rated++;
      for (const t of [title, episode]) t.unique.add(id);
      if (known.has(id)) {
        knownHits++;
        for (const t of [title, episode]) t.uniqueKnown.add(id);
      }
    }
    if (!rated) continue;
    const unknown = rated - knownHits;
    for (const t of [title, episode]) {
      if (unknown === 0) t.i0++;
      else if (unknown === 1) t.i1++;
      else if (unknown === 2) t.i2++;
      t.rated++;
      t.knownWords += knownHits;
      t.words += rated;
    }
  }
  return { title, episodes };
}

export const pct1 = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);
const pct0 = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/** The reader's figures for each episode with a rated sentence, keyed by episode number. */
export function episodeComprehension(
  corpus: TitleCorpus,
  known: ReadonlySet<number>,
  ignored: ReadonlySet<number>,
): Map<number, EpisodeComprehensionStats> {
  const out = new Map<number, EpisodeComprehensionStats>();
  const { episodes } = tally(corpus, known, ignored);
  for (const [index, t] of episodes.entries()) {
    const row = corpus.episodes[index];
    if (!row || t.rated <= 0) continue;
    out.set(row.episode, {
      knownWordPct: pct1(t.knownWords, t.words),
      i0Count: t.i0,
      i1Count: t.i1,
      i2Count: t.i2,
      totalRated: t.rated,
      uniqueWords: t.unique.size,
      uniqueKnown: t.uniqueKnown.size,
    });
  }
  return out;
}

/** The reader's figures for the whole title, with its volume figures; null when the title has no sentences. */
export function mediaComprehension(corpus: TitleCorpus, known: ReadonlySet<number>, ignored: ReadonlySet<number>) {
  if (corpus.volume.sentences === 0) return null;
  const { title: t } = tally(corpus, known, ignored);
  const { characterSum, characterSentences, difficultySum, difficultySentences } = corpus.volume;
  const characterAverage = characterSentences > 0 ? characterSum / characterSentences : 0;
  return {
    knownWordPct: pct1(t.knownWords, t.words),
    uniqueWordPct: pct1(t.uniqueKnown.size, t.unique.size),
    knownSentencePct: pct0(t.i0, t.rated),
    i1SentencePct: pct0(t.i1, t.rated),
    i2SentencePct: pct0(t.i2, t.rated),
    i0Count: t.i0,
    i1Count: t.i1,
    i2Count: t.i2,
    totalRated: t.rated,
    wordCount: t.words,
    uniqueWordCount: t.unique.size,
    uniqueKnownCount: t.uniqueKnown.size,
    characterCount: Math.round(characterSum),
    avgSentenceLength: Math.round(characterAverage * 10) / 10,
    avgDifficulty: difficultySentences > 0 ? Math.round(difficultySum / difficultySentences) : null,
  };
}
