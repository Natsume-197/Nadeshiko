import type { EntityManager } from 'typeorm';
import type { SlimToken } from '@app/models/Segment';
import { lookupKeys } from '@app/services/dictionary/import/entries';
import { loadWordAttributionLookup } from '@app/services/search/segmentDocument/wordAttributionLookup';
import * as wa from '@app/services/search/segmentDocument/wordAttribution';
import { isStudyWord } from '@app/services/study/sources';
import { InvalidRequestError } from '@app/errors';
import type { CatalogueCharacter } from '@app/services/mediaNames/readings';

export interface Prompt {
  sid: number;
  m: number;
  b: number;
  s: string;
  id: number;
  opts: number[];
  ja: string;
  en: string;
  /** Who in the title sounds like the word. */
  who: string[];
}

const hiragana = (text: string) => text.replace(/[ァ-ヶ]/g, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60));

/** The names of a title by how they sound, its characters first, written as the model learnt to read them. */
async function namesOf(db: EntityManager, media: number): Promise<Map<string, string[]>> {
  const [built]: Array<{ characters: CatalogueCharacter[] | null }> = await db.query(
    'SELECT characters FROM "MediaNameBuild" WHERE media_id = $1',
    [media],
  );
  const names: Array<{ surface: string; reading: string; key: string }> = await db.query(
    `SELECT surface, reading, key FROM "MediaName" WHERE media_id = $1 AND status = 'active' AND reading <> '' ORDER BY surface`,
    [media],
  );
  const found = new Map<string, string[]>();
  const add = (sound: string, name: string) => {
    const same = found.get(sound) ?? [];
    if (!same.includes(name)) found.set(sound, [...same, name]);
  };
  for (const { native, first, last } of built?.characters ?? []) {
    for (const [run] of (native ?? '').matchAll(/[ぁ-ゖー]{2,}|[ァ-ヺー]{2,}/g)) {
      if (!/^(さん|ちゃん|くん)$/.test(run)) add(hiragana(run), `${native} ${[first, last].filter(Boolean).join(' ')}`);
    }
  }
  for (const { surface, reading, key } of names) {
    add(hiragana(reading), `${surface} ${reading} ${key.slice(0, 1).toUpperCase()}${key.slice(1).toLowerCase()}`);
  }
  return found;
}

export async function digest(db: EntityManager, media: number) {
  const [row] = await db.query(
    `SELECT md5(string_agg(md5(jsonb_build_array(id,content,content_english,tokens)::text),'' ORDER BY id)) AS hash
 FROM "Segment" WHERE status='ACTIVE' AND media_id=$1 AND tokens IS NOT NULL`,
    [media],
  );
  return row.hash as string;
}

// Same candidates and context window markers as the V1 training export.
export async function prompts(db: EntityManager, media: number) {
  const lookup = await loadWordAttributionLookup();
  const sentences: { id: number; ja: string; en: string | null; tokens: SlimToken[] }[] = await db.query(
    `SELECT id,content ja,content_english en,tokens FROM "Segment" WHERE media_id=$1 AND status='ACTIVE' AND tokens IS NOT NULL ORDER BY id`,
    [media],
  );
  const names = await namesOf(db, media);
  const rows: Prompt[] = [];
  const flat = (s: string) => s.replace(/\s+/g, ' ');
  for (const line of sentences)
    for (const t of line.tokens) {
      if (/\p{Script=Han}/u.test(t.s) || !wa.isCountableToken(t)) continue;
      const id = wa.attributeToken(t, lookup);
      if (id === null) continue;
      const ids = new Set([id]);
      function add(k?: string) {
        if (k) for (const key of lookupKeys(k)) wa.addCandidatesForKey(lookup, key, ids, true);
      }
      add(t.d);
      add(t.s);
      if ('n' in t && typeof t.n === 'string') add(t.n);
      const i = 'えけせてねべめれげ'.indexOf(t.d.at(-2) ?? '');
      if (t.pt === 'verb' && t.d.endsWith('る') && i >= 0) add(t.d.slice(0, -2) + 'うくすつぬぶむるぐ'[i]);
      const q = { lemma: t.d, surface: t.s, reading: t.r || undefined, pos: t.pt || undefined, locale: 'en' as const };
      const opts = [...ids]
        .flatMap((c) => {
          const w = lookup.words.get(c);
          return w ? [{ c, score: wa.scoreAttributionWord(w, q) }] : [];
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 9)
        .map((x) => x.c);
      if (!opts.includes(id)) opts.push(id);
      if (line.ja.slice(t.b, t.b + t.s.length) !== t.s) throw new InvalidRequestError('Reparse title first');
      rows.push({
        sid: line.id,
        m: media,
        b: t.b,
        s: t.s,
        id,
        opts: opts.sort((a, b) => a - b),
        ja: flat(line.ja.slice(0, t.b)) + '【' + t.s + '】' + flat(line.ja.slice(t.b + t.s.length)),
        en: line.en ?? '',
        who: names.get(hiragana(t.s))?.slice(0, 2) ?? [],
      });
    }
  const traits: { id: number; pos: string[]; jlpt: boolean }[] = await db.query(
    `SELECT x.id, EXISTS(SELECT FROM dict.jlpt WHERE word_id=x.id) jlpt,
 ARRAY(SELECT unnest(pos) FROM dict.sense WHERE word_id=x.id AND lang='eng') pos FROM unnest($1::int[]) x(id)`,
    [[...new Set(rows.map((r) => r.id))]],
  );
  const keep = new Set(traits.filter((t) => isStudyWord({ ...t, name: false })).map((t) => t.id));
  return rows.filter((r) => keep.has(r.id));
}

/** A word of the dictionary as the model learnt to read it. */
export interface PromptWord {
  id: number;
  /** How it is written, how it sounds, and what it means. */
  h: string;
  r: string;
  g: string;
  /** It is usually written in kana. */
  uk: boolean;
}

/** What the model reads of each option. It was taught with these very texts: another way to cut the meanings is another
 * question to it. */
export async function describeWords(db: EntityManager, ids: readonly number[]): Promise<PromptWord[]> {
  const rows: Array<{ id: number; kanji: string[]; kana: string[]; senses: string[] | null; uk: boolean | null }> =
    await db.query(
      `SELECT x.id,
              ARRAY(SELECT text FROM dict.form WHERE word_id = x.id AND active AND NOT kana AND NOT tags && $2 ORDER BY idx LIMIT 1) AS kanji,
              ARRAY(SELECT text FROM dict.form WHERE word_id = x.id AND active AND kana AND NOT tags && $2 ORDER BY idx LIMIT 1) AS kana,
              (SELECT array_agg((SELECT string_agg(g->>'text', ', ' ORDER BY n)
                                   FROM jsonb_array_elements(glosses) WITH ORDINALITY AS e(g, n) WHERE n <= 3) ORDER BY idx)
                 FROM (SELECT glosses, idx FROM dict.sense WHERE word_id = x.id AND lang = 'eng' ORDER BY idx LIMIT 4) s) AS senses,
              (SELECT 'uk' = ANY(misc) FROM dict.sense WHERE word_id = x.id AND lang = 'eng' ORDER BY idx LIMIT 1) AS uk
         FROM unnest($1::int[]) AS x(id)`,
      [ids, ['sK', 'sk', 'rK', 'oK', 'iK', 'rk', 'ok', 'ik']],
    );
  return rows.map(({ id, kanji: [kanji], kana: [kana], senses, uk }) => ({
    id,
    h: kanji ?? kana ?? '?',
    r: kana ?? '',
    g: (senses ?? []).join('; ').slice(0, 130),
    uk: uk === true || kanji === undefined,
  }));
}
