import { kanjiTarget } from '@brigadasos/nadeshiko-shared/study';
import type { KanjiSelection } from '@brigadasos/nadeshiko-shared/studyApi';
import type { DataSource } from 'typeorm';
import { toHiragana } from '../dictionary/import/entries';
import { type ReadingKey, readingInWord, readingKey } from '../dictionary/kanji';
import { wordSummaries } from '../dictionary/vocabulary';
import { spokenWord } from './spokenWords';

interface Candidate {
  id: number;
  spelling: string;
  glyphs: string[];
  score: number;
  useful: boolean;
  hasScene: boolean;
}

type Index = Map<string, Candidate[]>;

interface KanjiMeta {
  strokeCount: number;
  components: string[];
  readings: Array<{ key: ReadingKey; bucket: string; kind: 'on' | 'kun' }>;
}

/** Index the preferred written form once for all courses. Leave out names, kana words,
 * affixes and obsolete spellings even when a very common homograph exists. */
export async function writingVocabulary(db: DataSource, counts: ReadonlyMap<number, number>): Promise<Index> {
  const rows: Array<{ id: number; spelling: string; common: boolean; rank: number | null; level: number | null }> =
    await db.query(`
    SELECT w.id, f.text AS spelling, w.common, freq.rank, j.level
    FROM dict.word w
    JOIN LATERAL (SELECT text,tags FROM dict.form
      WHERE word_id=w.id AND active AND NOT kana ORDER BY common DESC, idx LIMIT 1) f ON true
    JOIN dict.sense s ON s.word_id=w.id AND s.lang='eng' AND s.idx=0
    LEFT JOIN dict.frequency freq ON freq.word_id=w.id
    LEFT JOIN dict.jlpt j ON j.word_id=w.id
    WHERE w.active AND w.source='jmdict'
      AND EXISTS (SELECT 1 FROM dict.form k WHERE k.word_id=w.id AND k.active AND k.kana)
      AND NOT f.tags && '{sK,rK,oK,iK,io}'
      AND NOT s.misc && '{uk,arch,obs,rare}'
      AND coalesce(s.pos[1],'') NOT IN ('suf','pref','n-suf','n-pref','ctr','prt','aux','aux-v','aux-adj','exp')`);
  const index: Index = new Map();
  for (const { id, spelling, common, rank, level } of rows) {
    // Digits and Latin abbreviations make poor handwriting prompts (e.g. １月).
    if (spokenWord(id) !== id || !/^[ぁ-ゖァ-ヺー々\p{Unified_Ideograph}]+$/u.test(spelling)) continue;
    const glyphs = [...new Set(spelling.match(/\p{Unified_Ideograph}/gu))];
    if (!glyphs.length) continue;
    const scenes = counts.get(id) ?? 0;
    // Logarithms keep one very talkative show from dominating the dictionary.
    const frequency = rank ? Math.max(0, Math.log2(50000 / rank)) : 0;
    const score =
      frequency +
      Math.min(5, Math.log2(1 + scenes)) +
      (common ? 3 : 0) +
      (level ?? 0) * 0.5 -
      Math.max(0, spelling.length - 3) * 2;
    // Require evidence beyond a common flag for extra cards (e.g. 上田 as a rice field).
    const useful = level !== null || (common && (frequency > 0 || scenes > 0)) || (frequency >= 1 && scenes >= 5);
    const candidate = { id, spelling, glyphs, score, useful, hasScene: scenes > 0 };
    for (const glyph of glyphs) {
      const list = index.get(glyph) ?? [];
      list.push(candidate);
      index.set(glyph, list);
    }
  }
  return index;
}

// Only look up the exact reading and furigana of the strongest eligible examples.
const SHORTLIST = 24;
const EXTRA_SAFE = 12;
const MAX_PER_GLYPH = 3;
/** Introduce a small cohesive chapter of new kanji before reinforcing them with compounds. */
const CHAPTER_SIZE = 12;

const SIMPLE_SPELLING = /^\p{Unified_Ideograph}[ぁ-ゖ々]{0,3}$/u;
const POLITE_SIMPLE_SPELLING = /^お\p{Unified_Ideograph}[ぁ-ゖ々]{0,3}$/u;

function readingStem(reading: string): string {
  const plain = toHiragana(reading.replace(/-/g, ''));
  const dot = plain.indexOf('.');
  return dot === -1 ? plain : plain.slice(0, dot);
}

/** Order glyphs within a ranked level so visual components precede compounds built from them
 * (e.g. 木 before 本/林/森, 目 before 見) and simpler strokes introduce early without breaking
 * courses that already order components first. */
export function orderByComponents(glyphs: readonly string[], meta: ReadonlyMap<string, KanjiMeta>): string[] {
  if (glyphs.length <= 1) return [...glyphs];
  const set = new Set(glyphs);
  const inputPos = new Map(glyphs.map((g, i) => [g, i]));
  const strokes = (g: string) => meta.get(g)?.strokeCount ?? 99;

  // Directed edge part -> compound only when strictly fewer strokes (guaranteeing a DAG)
  // and within a local curriculum window so rare late-grade primitives (e.g. 乙 in Jōyō)
  // don't leapfrog hundreds of basic Grade-1 kanji.
  const MAX_PULL_DISTANCE = 350;
  const dependents = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const g of glyphs) {
    dependents.set(g, []);
    inDegree.set(g, 0);
  }
  for (const g of glyphs) {
    const childPos = inputPos.get(g) ?? 0;
    const seen = new Set<string>();
    for (const part of meta.get(g)?.components ?? []) {
      if (part === g || !set.has(part) || seen.has(part)) continue;
      if (strokes(part) >= strokes(g)) continue;
      if ((inputPos.get(part) ?? 0) - childPos > MAX_PULL_DISTANCE) continue;
      seen.add(part);
      dependents.get(part)?.push(g);
      inDegree.set(g, (inDegree.get(g) ?? 0) + 1);
    }
  }

  // Pull primitives forward when high-priority kanji in the same level depend on them.
  const effectivePos = new Map<string, number>();
  const computeEffective = (g: string): number => {
    const cached = effectivePos.get(g);
    if (cached !== undefined) return cached;
    let best = inputPos.get(g) ?? 0;
    for (const child of dependents.get(g) ?? []) {
      const childPos = computeEffective(child);
      if (childPos < best) best = childPos;
    }
    effectivePos.set(g, best);
    return best;
  };
  for (const g of glyphs) computeEffective(g);

  // Combine structural priority with gentle stroke-complexity progression so simple primitives
  // (一, 口, 木, 日, 月) establish the foundation before dense compounds without letting
  // low-stroke late-grade kanji jump ahead in full-corpus lists like Jōyō (2,136 kanji).
  const n = Math.max(1, glyphs.length - 1);
  const strokeWeight = Math.min(0.35, 110 / Math.max(110, glyphs.length));
  const posWeight = 1 - strokeWeight;
  const priority = (g: string) => {
    const pos = (effectivePos.get(g) ?? 0) / n;
    const strokeTerm = Math.min(strokes(g), 16) / 16;
    const unlockBonus = Math.min((dependents.get(g)?.length ?? 0) * 0.04, 0.2) * (strokeWeight / 0.35);
    return pos * posWeight + strokeTerm * strokeWeight - unlockBonus;
  };

  const ready = glyphs.filter((g) => (inDegree.get(g) ?? 0) === 0);
  const ordered: string[] = [];
  while (ready.length) {
    ready.sort((a, b) => priority(a) - priority(b) || (inputPos.get(a) ?? 0) - (inputPos.get(b) ?? 0));
    const next = ready.shift();
    if (next === undefined) break;
    ordered.push(next);
    for (const child of dependents.get(next) ?? []) {
      const remaining = (inDegree.get(child) ?? 1) - 1;
      inDegree.set(child, remaining);
      if (remaining === 0) ready.push(child);
    }
  }
  if (ordered.length < glyphs.length) {
    const done = new Set(ordered);
    for (const g of glyphs) if (!done.has(g)) ordered.push(g);
  }
  return ordered;
}

function fallbackTargets(glyph: string, skill: KanjiSelection['skill']): number[] {
  if (skill === 'both') return [kanjiTarget(glyph, 'writing'), kanjiTarget(glyph, 'recognition')];
  return [kanjiTarget(glyph, skill)];
}

export async function selectVocabulary(
  db: DataSource,
  index: Index,
  characters: string,
  previous?: string,
  fallbackSkill?: KanjiSelection['skill'],
) {
  const uniqueChars = [...new Set(characters)];
  if (!uniqueChars.length) return [];

  const metaRows = (await db.query(
    `SELECT k.character, k.stroke_count,
            coalesce(k.on_readings, '{}') AS on_readings,
            coalesce(k.kun_readings, '{}') AS kun_readings,
            coalesce(c.components, '{}') AS components
       FROM dict.kanji k
       LEFT JOIN dict.kanji_component c ON c.character = k.character
      WHERE k.character = ANY($1::text[])`,
    [uniqueChars],
  )) as Array<{
    character: string;
    stroke_count: number;
    on_readings: string[];
    kun_readings: string[];
    components: string[];
  }>;

  const meta = new Map<string, KanjiMeta>();
  for (const row of metaRows) {
    const readings: KanjiMeta['readings'] = [];
    for (const r of row.on_readings) {
      readings.push({ key: readingKey(r, readings.length), bucket: `on:${readingStem(r)}`, kind: 'on' });
    }
    for (const r of row.kun_readings) {
      readings.push({ key: readingKey(r, readings.length), bucket: `kun:${readingStem(r)}`, kind: 'kun' });
    }
    meta.set(row.character, {
      strokeCount: row.stroke_count,
      components: row.components,
      readings,
    });
  }

  // Ranked courses (`previous !== undefined`) teach components before compounds built from them;
  // custom pasted lists preserve the reader's own character order.
  const orderedGlyphs = previous !== undefined ? orderByComponents(uniqueChars, meta) : uniqueChars;
  const allowed = previous === undefined ? null : new Set(previous + characters);

  // Build each glyph's shortlist ensuring single-kanji and already-known-kanji words are never
  // crowded out of the top candidates before furigana lookup.
  const lists = new Map<string, Candidate[]>();
  const wanted = new Set<number>();
  const plannedKnown = new Set(previous);
  for (const glyph of orderedGlyphs) {
    plannedKnown.add(glyph);
    const eligible = (index.get(glyph) ?? [])
      .filter((row) => !allowed || row.glyphs.every((c) => allowed.has(c)))
      .sort((a, b) => b.score - a.score || a.id - b.id);
    const picked = new Map<number, Candidate>();
    for (const row of eligible.slice(0, SHORTLIST)) picked.set(row.id, row);
    let singles = 0;
    let safes = 0;
    for (const row of eligible) {
      if (row.glyphs.length === 1 && singles < EXTRA_SAFE) {
        picked.set(row.id, row);
        singles++;
      } else if (allowed && row.glyphs.every((c) => plannedKnown.has(c)) && safes < EXTRA_SAFE) {
        picked.set(row.id, row);
        safes++;
      }
      if (singles >= EXTRA_SAFE && safes >= EXTRA_SAFE) break;
    }
    const candidates = [...picked.values()].sort((a, b) => b.score - a.score || a.id - b.id);
    lists.set(glyph, candidates);
    for (const row of candidates) wanted.add(row.id);
  }

  const summaries = await wordSummaries(db, [...wanted], 'en');
  const words = new Map(summaries.map((word) => [word.id, word]));

  function readingInfo(row: Candidate, glyph: string) {
    const word = words.get(row.id);
    const specs = meta.get(glyph)?.readings ?? [];
    if (!specs.length) return null;
    // Never split a grouped reading like 大人 into guessed syllables.
    const parts =
      word?.furigana ?? (row.spelling === glyph && word?.reading ? [{ text: glyph, ruby: word.reading }] : []);
    const idx = readingInWord(
      parts,
      glyph,
      specs.map((s) => s.key),
    );
    if (idx !== null) return specs[idx] ?? null;
    // Conjugated/nominalized stems (e.g. 休み vs 休む, 遊び vs 遊ぶ) still share the same kun stem.
    const ruby = parts.find((part) => part.text === glyph && part.ruby)?.ruby;
    return ruby ? (specs.find((spec) => spec.key.forms.has(ruby)) ?? null) : null;
  }

  // Precompute valid dictionary-matching candidates, strong pools, and best level-wide score per
  // reading bucket so early chapters don't settle for obscure words when a common one arrives soon.
  const pools = new Map<
    string,
    { all: Candidate[]; strong: Candidate[]; useful: Candidate[]; bestByBucket: Map<string, number> }
  >();
  for (const glyph of orderedGlyphs) {
    const all = (lists.get(glyph) ?? []).filter((row) => words.get(row.id)?.headword === row.spelling);
    const useful = all.filter((row) => row.useful);
    const examples = useful.filter((row) => row.hasScene);
    const strong = examples.length ? examples : useful;
    const bestByBucket = new Map<string, number>();
    for (const row of strong) {
      const info = readingInfo(row, glyph);
      if (!info) continue;
      const prev = bestByBucket.get(info.bucket);
      if (prev === undefined || row.score > prev) bestByBucket.set(info.bucket, row.score);
    }
    pools.set(glyph, { all, strong, useful, bestByBucket });
  }

  const introduced = new Set(previous);
  const chosenSpellings = new Set<string>();
  const output: number[] = [];
  let lastGlyphs = new Set<string>();
  const state = new Map(
    orderedGlyphs.map((g) => [
      g,
      {
        count: 0,
        buckets: new Set<string>(),
        kinds: new Set<'on' | 'kun'>(),
        hasSingle: false,
      },
    ]),
  );

  function recordWord(row: Candidate) {
    if (chosenSpellings.has(row.spelling)) return;
    chosenSpellings.add(row.spelling);
    output.push(row.id);
    lastGlyphs = new Set(row.glyphs);
    for (const g of row.glyphs) {
      introduced.add(g);
      const st = state.get(g);
      if (!st) continue;
      st.count++;
      if (row.glyphs.length === 1) st.hasSingle = true;
      const info = readingInfo(row, g);
      if (info) {
        st.buckets.add(info.bucket);
        st.kinds.add(info.kind);
      }
    }
  }

  function pickWave1Word(glyph: string): Candidate | null {
    const pool = pools.get(glyph);
    if (!pool?.all.length) return null;
    const isSafe = (row: Candidate) => !allowed || row.glyphs.every((c) => c === glyph || introduced.has(c));
    const isSimple = (row: Candidate) =>
      row.glyphs.length === 1 && (SIMPLE_SPELLING.test(row.spelling) || POLITE_SIMPLE_SPELLING.test(row.spelling));
    const pickBestSimple = (list: readonly Candidate[], floor: number) =>
      list.find((row) => row.glyphs.length === 1 && SIMPLE_SPELLING.test(row.spelling) && row.score >= floor) ??
      list.find((row) => isSimple(row) && row.score >= floor);

    // Strictly prefer zero-ambush words (only `glyph` + already-introduced kanji), favoring
    // clean single-kanji words when competitive so each kanji gets a clear introduction.
    // Don't drop a core dictionary word (e.g. 一つ) just because only an obscure word has a scene.
    const safeStrong = pool.strong.filter((row) => !chosenSpellings.has(row.spelling) && isSafe(row));
    const safeUseful = pool.useful.filter((row) => !chosenSpellings.has(row.spelling) && isSafe(row));
    const strongPick = safeStrong[0] ? (pickBestSimple(safeStrong, safeStrong[0].score - 10) ?? safeStrong[0]) : null;
    const usefulSimple = safeUseful[0] ? pickBestSimple(safeUseful, safeUseful[0].score - 10) : null;
    if (
      usefulSimple &&
      (!strongPick ||
        (!isSimple(strongPick) && usefulSimple.score >= strongPick.score - 2) ||
        usefulSimple.score >= strongPick.score + 3)
    ) {
      return usefulSimple;
    }
    if (strongPick) return strongPick;
    for (const list of [safeUseful, pool.all.filter((row) => !chosenSpellings.has(row.spelling) && isSafe(row))]) {
      const best = list[0];
      if (!best) continue;
      return pickBestSimple(list, best.score - 10) ?? best;
    }

    // Fallback only for bound kanji that have no word using solely introduced kanji: minimize
    // the number of extra unseen kanji introduced at once.
    const unseenCount = (row: Candidate) => row.glyphs.filter((c) => c !== glyph && !introduced.has(c)).length;
    for (const list of [pool.strong, pool.all]) {
      const avail = list.filter((row) => !chosenSpellings.has(row.spelling));
      if (!avail.length) continue;
      avail.sort((a, b) => unseenCount(a) - unseenCount(b) || b.score - a.score || a.id - b.id);
      return avail[0] ?? null;
    }
    return null;
  }

  function pickWave2Word(glyph: string, isFinalChapter: boolean, requireBatch?: ReadonlySet<string>): Candidate | null {
    const st = state.get(glyph);
    const pool = pools.get(glyph);
    if (!st || !pool || st.count >= MAX_PER_GLYPH) return null;
    const safe = pool.strong.filter(
      (row) =>
        !chosenSpellings.has(row.spelling) &&
        (!allowed || row.glyphs.every((c) => introduced.has(c))) &&
        (!requireBatch || row.glyphs.some((c) => requireBatch.has(c))),
    );
    if (!safe.length) return null;

    // Don't settle for a weak early-chapter word when a much stronger word for the same reading
    // (or for this kanji overall) will unlock once later chapters of this level are introduced.
    const bestOverallRemaining = isFinalChapter
      ? -Infinity
      : (pool.strong.find((row) => {
          if (chosenSpellings.has(row.spelling)) return false;
          const info = readingInfo(row, glyph);
          return info !== null && !st.buckets.has(info.bucket);
        })?.score ?? -Infinity);
    const worthNow = (row: Candidate, bucket: string) => {
      if (isFinalChapter) return true;
      const bucketBest = pool.bestByBucket.get(bucket) ?? row.score;
      return row.score >= bucketBest - 1.5 && row.score >= bestOverallRemaining - 3.5;
    };

    const distinctStem = safe.find((row) => {
      const info = readingInfo(row, glyph);
      return info !== null && !st.buckets.has(info.bucket) && worthNow(row, info.bucket);
    });

    // 1. Prefer an uncovered reading of the opposite kind (on vs kun) when reasonably competitive.
    const opposite = safe.find((row) => {
      const info = readingInfo(row, glyph);
      return (
        info !== null &&
        !st.buckets.has(info.bucket) &&
        !st.kinds.has(info.kind) &&
        worthNow(row, info.bucket) &&
        (!distinctStem || row.score >= distinctStem.score - 3.5)
      );
    });
    if (opposite) return opposite;

    // 2. Otherwise pick any new distinct reading stem (skipping same-stem okurigana variants).
    if (distinctStem) return distinctStem;

    // 3. With only one covered reading from a standalone word, still teach one useful compound.
    if (st.count === 1 && st.hasSingle) {
      const bestCompoundInLevel = isFinalChapter
        ? -Infinity
        : (pool.strong.find((row) => row.glyphs.length > 1 && !chosenSpellings.has(row.spelling))?.score ?? -Infinity);
      return safe.find((row) => row.glyphs.length > 1 && row.score >= bestCompoundInLevel - 2) ?? null;
    }
    return null;
  }

  function emitSpaced(glyphs: readonly string[], isFinalChapter: boolean, requireBatch?: ReadonlySet<string>) {
    const deferred: string[] = [];
    for (const glyph of glyphs) {
      const picked = pickWave2Word(glyph, isFinalChapter, requireBatch);
      if (!picked) continue;
      if (picked.glyphs.some((g) => lastGlyphs.has(g))) {
        deferred.push(glyph);
        continue;
      }
      recordWord(picked);
    }
    for (const glyph of deferred) {
      const picked = pickWave2Word(glyph, isFinalChapter, requireBatch);
      if (picked) recordWord(picked);
    }
  }

  // Rolling chapters: introduce a small batch cleanly in Wave 1, then reinforce with compounds
  // & secondary readings in Wave 2 so learners never face unseen-kanji ambushes or 3x clumping.
  const earlier: string[] = [];
  for (let start = 0; start < orderedGlyphs.length; start += CHAPTER_SIZE) {
    const batch = orderedGlyphs.slice(start, start + CHAPTER_SIZE);
    const batchSet = new Set(batch);
    const isFinalChapter = start + CHAPTER_SIZE >= orderedGlyphs.length;

    // Wave 1: 1 clean intro card per glyph in this chapter.
    for (const glyph of batch) {
      const st = state.get(glyph);
      if (st && st.count === 0) {
        const picked = pickWave1Word(glyph);
        if (picked) {
          recordWord(picked);
        } else if (fallbackSkill && meta.has(glyph)) {
          for (const target of fallbackTargets(glyph, fallbackSkill)) output.push(target);
          lastGlyphs = new Set([glyph]);
          st.count++;
        }
      }
      introduced.add(glyph);
    }

    // Wave 2: round-robin reinforcement passes (spaced apart, zero unseen kanji).
    for (let pass = 0; pass < MAX_PER_GLYPH - 1; pass++) {
      emitSpaced(batch, isFinalChapter);
      emitSpaced(earlier, isFinalChapter, isFinalChapter ? undefined : batchSet);
    }

    earlier.push(...batch);
  }

  return output;
}

const MAX_PER_HOMOPHONE_SET = 3;

/** Build homophone practice sets (2+ common words sharing the same kana reading) within the
 * selected kanji scope. When `previous` is provided, partner homophones from earlier levels are
 * paired with newly introduced homophones (e.g. 会う/合う, 帰る/変える/返る, 気/木). */
export async function selectHomophones(
  db: DataSource,
  index: Index,
  characters: string,
  previous?: string,
): Promise<number[]> {
  const selected = new Set(characters);
  if (!selected.size) return [];
  const allowed = previous === undefined ? null : new Set(previous + characters);

  const pool = new Map<string, Candidate>();
  const collect = (glyphs: Iterable<string>) => {
    for (const glyph of glyphs) {
      for (const row of index.get(glyph) ?? []) {
        if (!row.useful || pool.has(row.spelling)) continue;
        if (allowed && !row.glyphs.every((c) => allowed.has(c))) continue;
        pool.set(row.spelling, row);
      }
    }
  };
  collect(selected);
  const selectedIds = [...pool.values()].map((row) => row.id);
  if (!selectedIds.length) return [];

  if (previous) collect(new Set(previous));

  const allCandidates = [...pool.values()];
  const kanaRows = (await db.query(
    `SELECT w.id,
            (SELECT k.text FROM dict.form k
              WHERE k.word_id = w.id AND k.active AND k.kana
              ORDER BY k.common DESC, k.idx LIMIT 1) AS reading
       FROM dict.word w
      WHERE w.id = ANY($1::int[])`,
    [allCandidates.map((row) => row.id)],
  )) as Array<{ id: number; reading: string | null }>;
  const readingOf = new Map<number, string>();
  for (const row of kanaRows) {
    if (row.reading) readingOf.set(row.id, toHiragana(row.reading));
  }

  const byReading = new Map<string, Candidate[]>();
  for (const row of allCandidates) {
    const reading = readingOf.get(row.id);
    if (!reading) continue;
    const list = byReading.get(reading) ?? [];
    list.push(row);
    byReading.set(reading, list);
  }

  // Keep readings with >= 2 distinct spellings where at least one uses a kanji from `selected`.
  const sets: Array<{ reading: string; words: Candidate[]; weight: number }> = [];
  for (const [reading, list] of byReading) {
    if (list.length < 2) continue;
    if (!list.some((row) => row.glyphs.some((g) => selected.has(g)))) continue;
    list.sort((a, b) => b.score - a.score || a.id - b.id);
    const top = list[0];
    if (!top) continue;
    const tight = list.filter((row) => row.score >= top.score - 5.5).slice(0, MAX_PER_HOMOPHONE_SET);
    if (tight.length < 2 || !tight.some((row) => row.glyphs.some((g) => selected.has(g)))) continue;
    const second = tight[1];
    if (!second) continue;
    sets.push({ reading, words: tight, weight: top.score + second.score });
  }
  if (!sets.length) return [];

  sets.sort((a, b) => b.weight - a.weight || a.reading.localeCompare(b.reading));
  const wanted = [...new Set(sets.flatMap((set) => set.words.map((word) => word.id)))];
  const summaries = await wordSummaries(db, wanted, 'en');
  const words = new Map(summaries.map((word) => [word.id, word]));

  const output: number[] = [];
  const emitted = new Set<number>();
  for (const set of sets) {
    const valid = set.words.filter((row) => words.get(row.id)?.headword === row.spelling);
    if (valid.length < 2) continue;
    for (const row of valid) {
      if (emitted.has(row.id)) continue;
      emitted.add(row.id);
      output.push(row.id);
    }
  }
  return output;
}
