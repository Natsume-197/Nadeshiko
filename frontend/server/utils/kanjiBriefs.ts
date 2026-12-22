import { fetchKanjiCard, fetchKanjiIndexList } from '~~/server/utils/kanjiIndexList';
import { logger } from '~~/server/utils/logger';

/**
 * A kanji's first reading and meaning, for the kanji row of the entry above a word search (商 ショウ "make a deal").
 * From the kanji index list (jōyō and JLPT kanji, about 2,400), loaded once a day per server process: one request,
 * never one per kanji. A kanji outside that list, or a failed load, just has no brief.
 */
export interface KanjiBrief {
  reading: string | null;
  meaning: string | null;
  /** The two shown by default: the first on and the first kun. */
  readings?: string[];
  /** Every reading, to find the one a word uses. */
  allReadings?: string[];
  meanings?: string[];
  jlpt?: number | null;
}

const KATAKANA_ONLY = /^[\u30A0-\u30FFー・]+$/;
const HAS_HIRAGANA = /[\u3040-\u309F]/;

function pickBriefReadings(readings: string[] | undefined, fallback: string | null): string[] {
  const list = (readings ?? []).map((r) => r.trim()).filter(Boolean);
  const on = list.find((r) => KATAKANA_ONLY.test(r));
  const kun = list.find((r) => HAS_HIRAGANA.test(r));
  const picked = [on, kun].filter((r): r is string => Boolean(r));
  if (picked.length > 0) return picked;
  if (list[0]) return [list[0]];
  return fallback ? [fallback] : [];
}

const TTL_MS = 24 * 60 * 60 * 1000;

let loaded: { at: number; briefs: Map<string, KanjiBrief> } | null = null;
let loading: Promise<Map<string, KanjiBrief>> | null = null;

async function load(): Promise<Map<string, KanjiBrief>> {
  const list = await fetchKanjiIndexList('en');
  return new Map(
    list.map((entry) => [
      entry.character,
      {
        reading: entry.reading ?? null,
        meaning: entry.meaning ?? null,
        readings: pickBriefReadings(entry.readings, entry.reading ?? null),
        allReadings: entry.readings?.length ? entry.readings : entry.reading ? [entry.reading] : [],
        meanings: entry.meanings?.length ? entry.meanings.slice(0, 2) : entry.meaning ? [entry.meaning] : [],
        jlpt: entry.jlpt ?? null,
      },
    ]),
  );
}

async function allBriefs(): Promise<Map<string, KanjiBrief>> {
  if (loaded && Date.now() - loaded.at < TTL_MS) return loaded.briefs;
  loading ??= load()
    .then((briefs) => {
      loaded = { at: Date.now(), briefs };
      return briefs;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

const HAN = /\p{Script=Han}/u;
const MAX_EXTRA_LOOKUPS = 8;

interface KanjiCardFallback {
  readings?: Array<{ kind?: string; reading?: string }>;
  meanings?: string[];
  jlpt?: number | null;
}

const extraBriefs = new Map<string, KanjiBrief | null>();

async function fetchMissingBrief(character: string): Promise<KanjiBrief | null> {
  if (extraBriefs.has(character)) return extraBriefs.get(character) ?? null;
  try {
    const card = await fetchKanjiCard<KanjiCardFallback>(character, 'en', 'short');
    const on = card.readings?.find((r) => r.kind === 'on' && r.reading)?.reading ?? null;
    const kun = card.readings?.find((r) => r.kind === 'kun' && r.reading)?.reading ?? null;
    const readings = [on, kun].filter((r): r is string => Boolean(r));
    const meanings = (card.meanings ?? []).slice(0, 2);
    const brief: KanjiBrief | null =
      readings.length > 0 || meanings.length > 0
        ? {
            reading: readings[0] ?? null,
            meaning: meanings[0] ?? null,
            readings,
            allReadings: (card.readings ?? []).flatMap((r) => (r.reading ? [r.reading] : [])),
            meanings,
            jlpt: card.jlpt ?? null,
          }
        : null;
    extraBriefs.set(character, brief);
    return brief;
  } catch {
    return null;
  }
}

/** Briefs for the kanji in these words, by character; falls back to KANJIDIC card for non-jōyō kanji. */
export async function kanjiBriefs(words: readonly string[]): Promise<Record<string, KanjiBrief>> {
  const characters = [...new Set(words.flatMap((word) => [...word].filter((character) => HAN.test(character))))];
  if (characters.length === 0) return {};
  try {
    const briefs = await allBriefs();
    const result: Record<string, KanjiBrief> = {};
    const missing: string[] = [];

    for (const character of characters) {
      const brief = briefs.get(character);
      if (brief) result[character] = brief;
      else missing.push(character);
    }

    if (missing.length > 0) {
      const fetched = await Promise.all(
        missing
          .slice(0, MAX_EXTRA_LOOKUPS)
          .map(async (character) => [character, await fetchMissingBrief(character)] as const),
      );
      for (const [character, brief] of fetched) {
        if (brief) result[character] = brief;
      }
    }

    return result;
  } catch (error) {
    logger.warn({ err: error }, 'Kanji briefs for the word entry could not be loaded');
    return {};
  }
}

/** For tests: forget the loaded list. */
export function resetKanjiBriefs(): void {
  loaded = null;
  loading = null;
  extraBriefs.clear();
}
