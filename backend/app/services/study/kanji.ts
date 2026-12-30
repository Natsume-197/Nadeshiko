import { isKanaUnit, kanaLookalikes, romajiOf } from '@brigadasos/nadeshiko-shared/studyKana';
import {
  isCharacterTarget,
  isKanaTarget,
  parseStudyCardKey,
  targetCharacter,
  targetSkill,
  writingCue,
  KNOWN_INTERVAL_DAYS,
  type KanjiSkill,
} from '@brigadasos/nadeshiko-shared/study';
import { KANKEN_LEVELS, type Grid } from '@brigadasos/nadeshiko-shared/kanjiGrid';
import type {
  HomophoneHint,
  KanjiComponentHint,
  KanjiExercise,
  KanjiSimilarHint,
} from '@brigadasos/nadeshiko-shared/studyApi';
import type { Db } from './db';
import type { DictionaryCandidate } from '../dictionary/identify';
import { glossSummary } from '../dictionary/vocabulary';
import type { StudyScene } from './scenes';

type CharacterRow = Omit<KanjiExercise, 'skill' | 'components'> & {
  isKanji: boolean;
  components: KanjiComponentHint[] | null;
};

async function loadGlyphs(db: Db, characters: Iterable<string>, locale: 'en' | 'es') {
  const unique = [...new Set(characters)];
  if (!unique.length) return new Map<string, CharacterRow>();
  const rows: CharacterRow[] = await db.query(
    `SELECT t.character, k.character IS NOT NULL AS "isKanji",
       coalesce(k.stroke_count, cardinality(s.paths), 0)::int AS "strokeCount", l.level,
       CASE WHEN $2='es' AND cardinality(k.meanings_es)>0 THEN k.meanings_es ELSE coalesce(k.meanings_en,'{}') END AS meanings,
       coalesce(k.kun_readings,'{}') || coalesce(k.on_readings,'{}') AS readings,
       coalesce(s.paths,'{}') AS strokes, coalesce(s.numbers,'[]') AS numbers,
       (SELECT jsonb_agg(jsonb_build_object(
                 'character', part,
                 'meaning', coalesce(
                   CASE WHEN $2='es' AND cardinality(o.meanings_es)>0 THEN o.meanings_es[1] ELSE o.meanings_en[1] END,
                   r.meaning))
               ORDER BY ord)
          FROM unnest(c.components) WITH ORDINALITY AS u(part, ord)
          LEFT JOIN dict.kanji o ON o.character = part
          LEFT JOIN dict.radical r ON r.glyph = part
         WHERE part <> k.character) AS components
       FROM unnest($1::text[]) AS t(character)
       LEFT JOIN dict.kanji k USING (character)
       LEFT JOIN dict.kanji_component c USING (character)
       LEFT JOIN dict.kanji_strokes s USING (character)
       LEFT JOIN dict.kanji_kanken l USING (character)
       WHERE k.character IS NOT NULL OR s.character IS NOT NULL`,
    [unique, locale],
  );
  return new Map(rows.map((row) => [row.character, row]));
}

const partOf = (
  { isKanji: _, components, ...row }: CharacterRow,
  skill: KanjiSkill,
  similar?: KanjiSimilarHint[],
): KanjiExercise => ({
  ...row,
  skill,
  ...(components?.length ? { components } : {}),
  ...(similar?.length ? { similar } : {}),
});

/** Curated symmetric clusters of classic visually confusable kanji where simple strokes or
 * single-component primitives would not otherwise overlap in KRADFILE. */
const CONFUSABLE_CLUSTERS = [
  '本木末未札体',
  '日目前白自由甲申旦旧',
  '人入八大太天夫犬',
  '土士王玉主工干',
  '牛午年千干',
  '力刀万方九',
  '己已巳',
  '左右石古',
  '見貝頁具',
  '小少水心',
  '鳥島烏馬鳴',
  '待持特時侍詩',
  '晴清精請情静',
  '縁緑録線',
  '読続売買',
  '運連遠達違',
  '週過適遇通',
  '池地他',
  '活話舌',
  '飲飯館',
  '微徴徹撤',
  '輪輸論倫',
  '林森休体',
  '矢失先知',
  '昼書画',
  '妹姉始姓',
  '銀鉄限根眼',
  '問間聞開閉',
  '折析祈近',
  '官宮営管',
];

const CURATED_SIMILAR = (() => {
  const map = new Map<string, string[]>();
  for (const cluster of CONFUSABLE_CLUSTERS) {
    const chars = Array.from(cluster);
    for (const ch of chars) {
      const existing = map.get(ch) ?? [];
      for (const other of chars) {
        if (other !== ch && !existing.includes(other)) existing.push(other);
      }
      map.set(ch, existing);
    }
  }
  return map;
})();

const KANJI_CHAR = /\p{Unified_Ideograph}/u;
const MAX_SIMILAR_PER_KANJI = 4;

async function loadSimilarKanji(
  db: Db,
  characters: Iterable<string>,
  locale: 'en' | 'es',
): Promise<Map<string, KanjiSimilarHint[]>> {
  const targets = [...new Set([...characters].filter((ch) => KANJI_CHAR.test(ch)))];
  const result = new Map<string, KanjiSimilarHint[]>();
  if (!targets.length) return result;

  // Dynamic visual lookalikes from shared KRADFILE components within ±2 strokes (jōyō kanji).
  const dynamicRows: Array<{ target: string; candidate: string }> = await db.query(
    `WITH t AS (
       SELECT k.character, k.stroke_count, c.components
         FROM dict.kanji k
         JOIN dict.kanji_component c ON c.character = k.character
        WHERE k.character = ANY($1::text[])
          AND cardinality(c.components) >= 2
     ), ranked AS (
       SELECT t.character AS target, o.character AS candidate,
              row_number() OVER (
                PARTITION BY t.character
                ORDER BY
                  (SELECT count(*) FROM unnest(oc.components) x WHERE x = ANY(t.components))::float /
                    greatest(1, cardinality(oc.components) + cardinality(t.components)
                      - (SELECT count(*) FROM unnest(oc.components) x WHERE x = ANY(t.components))) DESC,
                  abs(o.stroke_count - t.stroke_count),
                  coalesce(o.frequency, 9999),
                  o.character
              ) AS rn
         FROM t
         JOIN dict.kanji_component oc ON oc.components && t.components AND oc.character <> t.character
         JOIN dict.kanji o ON o.character = oc.character
        WHERE (o.grade BETWEEN 1 AND 8 AND o.grade <> 7)
          AND abs(o.stroke_count - t.stroke_count) <= 2
          AND (SELECT count(*) FROM unnest(oc.components) x WHERE x = ANY(t.components)) >= 2
     )
     SELECT target, candidate FROM ranked WHERE rn <= ${MAX_SIMILAR_PER_KANJI}`,
    [targets],
  );

  const candidateLists = new Map<string, string[]>();
  const allSimilarChars = new Set<string>();
  const addCandidate = (target: string, sim: string) => {
    const list = candidateLists.get(target) ?? [];
    if (list.includes(sim) || list.length >= MAX_SIMILAR_PER_KANJI + 2) return;
    list.push(sim);
    candidateLists.set(target, list);
    allSimilarChars.add(sim);
  };
  for (const target of targets) {
    for (const sim of CURATED_SIMILAR.get(target) ?? []) addCandidate(target, sim);
  }
  for (const row of dynamicRows) addCandidate(row.target, row.candidate);
  if (!allSimilarChars.size) return result;

  const details: Array<{ character: string; meaning: string | null; strokes: string[] | null }> = await db.query(
    `SELECT k.character,
            CASE WHEN $2='es' AND cardinality(k.meanings_es)>0 THEN k.meanings_es[1] ELSE k.meanings_en[1] END AS meaning,
            s.paths AS strokes
       FROM dict.kanji k
       LEFT JOIN dict.kanji_strokes s USING (character)
      WHERE k.character = ANY($1::text[])`,
    [[...allSimilarChars], locale],
  );
  const byChar = new Map(details.map((row) => [row.character, row]));

  for (const [target, list] of candidateLists) {
    const hints: KanjiSimilarHint[] = [];
    for (const sim of list) {
      if (hints.length >= MAX_SIMILAR_PER_KANJI) break;
      const info = byChar.get(sim);
      if (!info) continue;
      hints.push({
        character: info.character,
        meaning: info.meaning,
        ...(info.strokes?.length ? { strokes: info.strokes } : {}),
      });
    }
    if (hints.length) result.set(target, hints);
  }
  return result;
}

function singleKanjiDiff(target: string, other: string): { diffIndex: number; diffCharacter: string } | null {
  const a = Array.from(target);
  const b = Array.from(other);
  if (a.length !== b.length) return null;
  let diffIndex = -1;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    if (diffIndex !== -1) return null;
    diffIndex = i;
  }
  const diffCharacter = diffIndex >= 0 ? b[diffIndex] : undefined;
  return diffCharacter && KANJI_CHAR.test(diffCharacter) ? { diffIndex, diffCharacter } : null;
}

const MAX_HOMOPHONES_PER_WORD = 3;

async function loadHomophones(
  db: Db,
  items: ReadonlyArray<{ key: string; wordId: number; headword: string; reading: string }>,
  locale: 'en' | 'es',
): Promise<Map<string, HomophoneHint[]>> {
  const result = new Map<string, HomophoneHint[]>();
  if (!items.length) return result;
  const lang = locale === 'es' ? 'spa' : 'eng';
  const rows: Array<{
    idx: number;
    headword: string;
    glosses: Array<{ text: string }> | null;
  }> = await db.query(
    `SELECT q.idx::int AS idx, f.text AS headword,
            coalesce(
              (SELECT se.glosses FROM dict.sense se WHERE se.word_id = w.id AND se.lang = $4 ORDER BY se.idx LIMIT 1),
              (SELECT se.glosses FROM dict.sense se WHERE se.word_id = w.id AND se.lang = 'eng' ORDER BY se.idx LIMIT 1)
            ) AS glosses
       FROM unnest($1::int[], $2::text[], $3::text[]) WITH ORDINALITY AS q(word_id, headword, reading, idx)
       JOIN dict.form k ON k.kana AND k.active AND k.text = q.reading
       JOIN dict.word w ON w.id = k.word_id AND w.active AND w.source = 'jmdict' AND w.id <> q.word_id
       JOIN LATERAL (
         SELECT text, tags FROM dict.form
          WHERE word_id = w.id AND active AND NOT kana
          ORDER BY common DESC, idx LIMIT 1
       ) f ON true
       JOIN dict.sense s ON s.word_id = w.id AND s.lang = 'eng' AND s.idx = 0
       LEFT JOIN dict.frequency freq ON freq.word_id = w.id
      WHERE f.text <> q.headword
        AND NOT f.tags && '{sK,rK,oK,iK,io}'
        AND NOT s.misc && '{uk,arch,obs,rare}'
        AND coalesce(s.pos[1],'') NOT IN ('suf','pref','n-suf','n-pref','ctr','prt','aux','aux-v','aux-adj','exp')
        AND (w.common OR freq.rank <= 15000)
        AND (k.applies_to_kanji = '{}' OR '*' = ANY (k.applies_to_kanji) OR f.text = ANY (k.applies_to_kanji))
      ORDER BY q.idx, freq.rank NULLS LAST, w.common DESC, w.id`,
    [items.map((item) => item.wordId), items.map((item) => item.headword), items.map((item) => item.reading), lang],
  );

  const strokeChars = new Set<string>();
  const seenPerKey = new Map<string, Set<string>>();
  for (const row of rows) {
    const item = items[row.idx - 1];
    if (!item) continue;
    const seen = seenPerKey.get(item.key) ?? new Set<string>();
    seenPerKey.set(item.key, seen);
    const list = result.get(item.key) ?? [];
    if (list.length >= MAX_HOMOPHONES_PER_WORD || seen.has(row.headword)) continue;
    seen.add(row.headword);
    const diff = singleKanjiDiff(item.headword, row.headword);
    if (diff) strokeChars.add(diff.diffCharacter);
    list.push({
      headword: row.headword,
      gloss: glossSummary(row.glosses),
      ...(diff ?? {}),
    });
    result.set(item.key, list);
  }

  if (strokeChars.size) {
    const strokeRows: Array<{ character: string; paths: string[] }> = await db.query(
      `SELECT character, paths FROM dict.kanji_strokes WHERE character = ANY($1::text[])`,
      [[...strokeChars]],
    );
    const strokesByChar = new Map(strokeRows.map((r) => [r.character, r.paths]));
    for (const list of result.values()) {
      for (const hint of list) {
        if (!hint.diffCharacter) continue;
        const paths = strokesByChar.get(hint.diffCharacter);
        if (paths?.length) hint.strokes = paths;
      }
    }
  }
  return result;
}

/** Stroke references for characters shown in replacement writing scenes (e.g. inflected okurigana). */
export async function writingSceneParts(
  db: Db,
  scenes: readonly StudyScene[],
  locale: 'en' | 'es' = 'en',
): Promise<KanjiExercise[]> {
  const chars = new Set<string>();
  for (const scene of scenes) {
    const tokens = scene.segment.textJa.tokens ?? [];
    for (const i of scene.wordTokens) {
      const surface = tokens[i]?.s;
      if (surface) for (const glyph of surface) chars.add(glyph);
    }
  }
  return [...(await loadGlyphs(db, chars, locale)).values()].map((row) => partOf(row, 'writing'));
}

/** The strokes of these kana, which KanjiVG draws as it draws kanji. */
async function kanaStrokes(db: Db, characters: Iterable<string>) {
  const unique = [...new Set(characters)];
  if (!unique.length) return new Map<string, { strokes: string[]; numbers: [number, number][] }>();
  const rows: Array<{ character: string; strokes: string[]; numbers: [number, number][] }> = await db.query(
    `SELECT character, paths AS strokes, coalesce(numbers, '[]') AS numbers
       FROM dict.kanji_strokes WHERE character = ANY($1::text[])`,
    [unique],
  );
  return new Map(rows.map(({ character, ...row }) => [character, row]));
}

/** A kana card: romaji to read it by, strokes to write it with when the dictionary has them, and the kana it is
 * mistaken for. A pair (きゃ) is written in two squares, as a word is. */
async function kanaExercises(db: Db, slots: ReadonlyArray<{ wordId: number; key: string }>) {
  const asked = slots.filter((slot) => isKanaTarget(slot.wordId));
  const found = new Map<string, KanjiExercise>();
  if (!asked.length) return found;
  const units = asked.map((slot) => targetCharacter(slot.wordId));
  const letters = units.flatMap((unit) => [...Array.from(unit), ...kanaLookalikes(unit)]);
  const strokesOf = await kanaStrokes(db, letters);
  const letter = (character: string, skill: KanjiSkill): KanjiExercise => {
    const drawn = strokesOf.get(character);
    return {
      kana: true,
      character,
      skill,
      readings: romajiOf(character),
      meanings: [],
      strokes: drawn?.strokes ?? [],
      numbers: drawn?.numbers ?? [],
      level: null,
      strokeCount: drawn?.strokes.length ?? 0,
    };
  };
  for (const slot of asked) {
    const unit = targetCharacter(slot.wordId);
    const skill = targetSkill(slot.wordId);
    const similar: KanjiSimilarHint[] = kanaLookalikes(unit).map((character) => ({
      character,
      meaning: romajiOf(character)[0] ?? null,
      ...(strokesOf.get(character)?.strokes.length ? { strokes: strokesOf.get(character)?.strokes } : {}),
    }));
    const letters = Array.from(unit);
    const exercise =
      letters.length > 1
        ? {
            ...letter(unit, skill),
            readings: romajiOf(unit),
            parts: letters.map((character) => letter(character, 'writing')),
            strokes: [],
            numbers: [],
            strokeCount: letters.reduce((n, character) => n + (strokesOf.get(character)?.strokes.length ?? 0), 0),
          }
        : letter(unit, skill);
    found.set(slot.key, { ...exercise, ...(similar.length ? { similar } : {}) });
  }
  return found;
}

/** Load one batch for the session. Offline cards carry the same paths as the dictionary. */
export async function exercises(
  db: Db,
  slots: readonly { wordId: number; key: string; scene?: StudyScene | null }[],
  words: Map<string, DictionaryCandidate>,
  locale: 'en' | 'es',
  scenes: ReadonlyMap<string, readonly StudyScene[]> = new Map(),
) {
  const targets = new Set<string>();
  const writing = new Map<string, { wordId: number; word: DictionaryCandidate; answer: string; reading: string }>();
  const kana = await kanaExercises(db, slots);
  for (const slot of slots) {
    const { key, wordId } = slot;
    if (isKanaTarget(wordId)) continue;
    if (isCharacterTarget(wordId)) targets.add(targetCharacter(wordId));
    else if (parseStudyCardKey(key)?.kind === 'writing') {
      const word = words.get(key);
      if (!word) continue;
      const reading = parseStudyCardKey(key)?.reading ?? word.reading ?? '';
      const scene = slot.scene ?? scenes.get(key)?.[0] ?? null;
      const answer =
        (scene &&
          writingCue(
            word.headword,
            reading,
            scene.segment.textJa.content,
            scene.segment.textJa.tokens ?? [],
            scene.wordTokens,
          )?.answer) ??
        '';
      writing.set(key, { wordId, word, answer, reading });
      for (const glyph of word.headword) targets.add(glyph);
      for (const glyph of answer) targets.add(glyph);
    }
  }
  const found = kana;
  if (!targets.size && !writing.size) return found;
  const [byCharacter, similarByChar, homophonesByKey] = await Promise.all([
    loadGlyphs(db, targets, locale),
    loadSimilarKanji(db, targets, locale),
    loadHomophones(
      db,
      [...writing.entries()].map(([key, { wordId, word, reading }]) => ({
        key,
        wordId,
        headword: word.headword,
        reading,
      })),
      locale,
    ),
  ]);
  for (const { key, wordId } of slots) {
    if (!isCharacterTarget(wordId) || isKanaTarget(wordId)) continue;
    const ch = targetCharacter(wordId);
    const data = byCharacter.get(ch);
    if (data?.isKanji) found.set(key, partOf(data, targetSkill(wordId), similarByChar.get(ch)));
  }
  for (const [key, { word, answer, reading }] of writing) {
    const seen = new Set<string>();
    const parts: KanjiExercise[] = [];
    for (const glyph of [...word.headword, ...answer]) {
      if (seen.has(glyph)) continue;
      seen.add(glyph);
      const part = byCharacter.get(glyph);
      if (part) parts.push(partOf(part, 'writing', similarByChar.get(glyph)));
    }
    const definitions = word.entries.flatMap((e) => e.senses[0]?.definitions ?? []);
    const preferred = definitions.filter((d) => d.lang === locale);
    const meanings = [...new Set((preferred.length ? preferred : definitions).map((d) => d.text))];
    const level = KANKEN_LEVELS.findLast((level) => parts.some((p) => p.level === level)) ?? null;
    const homophones = homophonesByKey.get(key);
    found.set(key, {
      skill: 'writing',
      character: word.headword,
      readings: [reading],
      meanings,
      parts,
      ...(homophones?.length ? { homophones } : {}),
      level,
      strokes: [],
      numbers: [],
      strokeCount: Array.from(word.headword).reduce((n, g) => n + (byCharacter.get(g)?.strokeCount ?? 0), 0),
    });
  }
  return found;
}

/** Prefer direct practice. When several words use the same kanji, show the
 * weakest result so a familiar word does not hide a struggling one. */
export async function practiceGrid(db: Db, user: number) {
  const rows: Array<{ word_id: number; kind: number; state: number; interval_days: number }> = await db.query(
    `SELECT c.word_id,c.kind,c.state,c.interval_days FROM "StudyCard" c
      WHERE c.user_id=$1 AND c.state <> 0 AND c.removed_at IS NULL AND
        (c.kind IN (2,3) OR (c.kind=0 AND EXISTS (SELECT 1 FROM "StudySource" s WHERE s.id=c.source_id
          AND s.kanji->>'unit' IN ('word','homophones'))))
      ORDER BY c.word_id < 0 DESC, c.state=3 DESC, c.state=1 DESC, c.interval_days`,
    [user],
  );
  const ids = rows.flatMap((row) => (row.word_id > 0 ? [row.word_id] : []));
  const spellings: Array<{ word_id: number; text: string }> = ids.length
    ? await db.query(
        `SELECT DISTINCT ON (word_id) word_id,text FROM dict.form
      WHERE active AND NOT kana AND word_id=ANY($1::int[]) ORDER BY word_id,common DESC,idx`,
        [ids],
      )
    : [];
  const spelling = new Map(spellings.map((row) => [row.word_id, row.text]));
  const empty = (): Grid => ({ familiar: '', learning: '', weak: '', struggling: '' });
  const grids: Record<KanjiSkill, Grid> = { writing: empty(), recognition: empty() };
  const seen = { writing: new Set<string>(), recognition: new Set<string>() };
  for (const row of rows) {
    const level =
      row.state === 3
        ? 'struggling'
        : row.state === 1
          ? 'learning'
          : row.interval_days >= KNOWN_INTERVAL_DAYS
            ? 'familiar'
            : 'weak';
    const skill = row.kind === 2 ? 'writing' : 'recognition';
    // Kana cards are not on the kanji grids.
    const characters =
      row.word_id < 0
        ? [targetCharacter(row.word_id)].filter((glyph) => !isKanaUnit(glyph))
        : (spelling.get(row.word_id)?.match(/\p{Unified_Ideograph}/gu) ?? []);
    for (const glyph of characters) {
      if (seen[skill].has(glyph)) continue;
      seen[skill].add(glyph);
      grids[skill][level] += glyph;
    }
  }
  return grids;
}
