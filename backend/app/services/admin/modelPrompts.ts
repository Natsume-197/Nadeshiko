import type { EntityManager } from 'typeorm';
import type { SlimToken } from '@app/models/Segment';
import { lookupKeys } from '@app/services/dictionary/import/entries';
import { loadWordAttributionLookup } from '@app/services/search/segmentDocument/wordAttributionLookup';
import * as wa from '@app/services/search/segmentDocument/wordAttribution';
import { isStudyWord } from '@app/services/study/sources';
import { InvalidRequestError } from '@app/errors';

export interface Prompt {
  sid: number;
  m: number;
  b: number;
  s: string;
  id: number;
  opts: number[];
  ja: string;
  en: string;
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
