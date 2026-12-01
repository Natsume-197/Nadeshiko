import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import type { StoredForm, StoredSense, StoredWord } from '@app/services/dictionary/identify';
import {
  buildWordAttributionLookup,
  EMPTY_WORD_ATTRIBUTION_LOOKUP,
  type WordAttributionLookup,
} from './wordAttribution';

/** JMdict updates weekly; 24 hours with stale-while-revalidate avoids ever blocking a live search. */
const TTL_MS = 24 * 60 * 60 * 1000;

let cached: { lookup: WordAttributionLookup; loadedAt: number } | null = null;
let pending: Promise<WordAttributionLookup> | null = null;

async function load(): Promise<WordAttributionLookup> {
  try {
    if (!AppDataSource.isInitialized) {
      return EMPTY_WORD_ATTRIBUTION_LOOKUP;
    }

    const [wordsRes, formsRes, sensesRes, lookupRes] = await Promise.all([
      AppDataSource.query(
        `SELECT w.id, w.source, w.common, w.active, j.level AS jlpt, f.rank, f.per_million
           FROM dict.word w
           LEFT JOIN dict.jlpt j ON j.word_id = w.id
           LEFT JOIN dict.frequency f ON f.word_id = w.id
          WHERE w.source = 'jmdict' AND w.active = true`,
      ) as Promise<
        Array<{
          id: number;
          source: 'jmdict' | 'jmnedict';
          common: boolean;
          active: boolean;
          jlpt: number | null;
          rank: number | null;
          per_million: number | null;
        }>
      >,
      AppDataSource.query(
        `SELECT f.word_id, f.idx, f.text, f.kana, f.common, f.tags, f.applies_to_kanji, f.active
           FROM dict.form f
           JOIN dict.word w ON w.id = f.word_id
          WHERE w.source = 'jmdict' AND w.active = true
          ORDER BY f.word_id, f.idx`,
      ) as Promise<Array<StoredForm & { word_id: number }>>,
      AppDataSource.query(
        `SELECT s.word_id, s.idx, s.pos, s.misc
           FROM dict.sense s
           JOIN dict.word w ON w.id = s.word_id
          WHERE w.source = 'jmdict' AND w.active = true AND s.lang = 'eng'
          ORDER BY s.word_id, s.idx`,
      ) as Promise<Array<{ word_id: number; idx: number; pos: string[]; misc: string[] }>>,
      AppDataSource.query(
        `SELECT l.key, l.word_id
           FROM dict.lookup l
           JOIN dict.word w ON w.id = l.word_id
          WHERE w.source = 'jmdict' AND w.active = true`,
      ) as Promise<Array<{ key: string; word_id: number }>>,
    ]);

    if (wordsRes.length === 0) {
      logger.warn('dict.word is empty; segments are indexed without wordIds');
      cached = { lookup: EMPTY_WORD_ATTRIBUTION_LOOKUP, loadedAt: Date.now() };
      return EMPTY_WORD_ATTRIBUTION_LOOKUP;
    }

    const formsByWord = new Map<number, StoredForm[]>();
    for (const f of formsRes) {
      let arr = formsByWord.get(f.word_id);
      if (!arr) {
        arr = [];
        formsByWord.set(f.word_id, arr);
      }
      arr.push(f);
    }

    const sensesByWord = new Map<number, StoredSense[]>();
    for (const s of sensesRes) {
      let arr = sensesByWord.get(s.word_id);
      if (!arr) {
        arr = [];
        sensesByWord.set(s.word_id, arr);
      }
      arr.push({
        idx: s.idx,
        lang: 'eng',
        pos: s.pos,
        misc: s.misc,
        field: [],
        dialect: [],
        info: [],
        applies_to_kanji: [],
        applies_to_kana: [],
        glosses: [],
      });
    }

    const storedWords: StoredWord[] = wordsRes.map((r) => ({
      id: r.id,
      source: r.source,
      common: r.common,
      active: r.active,
      jlpt: r.jlpt,
      frequency: r.rank === null ? null : { rank: r.rank, perMillion: r.per_million ?? 0 },
      forms: formsByWord.get(r.id) ?? [],
      senses: sensesByWord.get(r.id) ?? [],
    }));

    const lookup = buildWordAttributionLookup(storedWords, lookupRes);
    cached = { lookup, loadedAt: Date.now() };
    return lookup;
  } catch (error) {
    // Indexing must not fail over wordIds. Keep previous snapshot if available; otherwise index without wordIds.
    if (cached) {
      logger.warn({ err: error }, 'Could not reload JMdict attribution lookup; keeping previous snapshot');
      return cached.lookup;
    }
    logger.warn({ err: error }, 'Could not load JMdict attribution lookup; indexing without wordIds');
    return EMPTY_WORD_ATTRIBUTION_LOOKUP;
  } finally {
    pending = null;
  }
}

/** Shared JMdict attribution lookup for `SegmentIndexer` and Smart Search, stale-while-revalidate once warm. */
export function loadWordAttributionLookup(): Promise<WordAttributionLookup> {
  if (cached) {
    if (Date.now() - cached.loadedAt >= TTL_MS && !pending) {
      pending = load();
    }
    return Promise.resolve(cached.lookup);
  }
  pending ??= load();
  return pending;
}

/** Drops the cached lookup, for tests. */
export function resetWordAttributionLookup(): void {
  cached = null;
  pending = null;
}
