import type { DataSource } from 'typeorm';
import { dictionaryVersion } from '@app/services/dictionary/version';
import { PINNED_WORD_IDS } from './data/pins';
import { toHiragana } from './kana';

/**
 * JMdict part-of-speech classes the stages ask about. They stand for the typed lookups (`HasExpressionLookup`,
 * `HasVerbOrAdjectiveLookup`, `IsFunctionClusterMatch`…), which test the `PartOfSpeech` of the entries under a key.
 * Two are not parts of speech: `kana` marks a kana spelling of a word that has no kanji spelling or is usually written
 * in kana (`HasKanaAppropriateCompoundLookup`), `common` a spelling of a JMdict common word (our stand-in for the
 * priority-score lookup, `HasPrioritizedNonNameCompoundLookup`). `noun` is any noun sense, `suf` a suffix one (`suf`,
 * `n-suf`), which together tell a suffix-only spelling (`NounSuffix` in upstream's masks). `usual-kana` marks a kana
 * spelling whose most frequent verb in our corpus is usually written in kana (する of 為る, いる of 居る; not ひく,
 * whose most frequent verb is 引く even though the rarer 轢く is written in kana), so the spelling already names it.
 */
export type LexClass =
  | 'exp'
  | 'verb'
  | 'adj-i'
  | 'adj-na'
  | 'adv'
  | 'prt'
  | 'conj'
  | 'aux'
  | 'kana'
  | 'common'
  | 'noun'
  | 'suf'
  | 'usual-kana';

const CLASS_BITS: Record<LexClass, number> = {
  exp: 1,
  verb: 2,
  'adj-i': 4,
  'adj-na': 8,
  adv: 16,
  prt: 32,
  conj: 64,
  aux: 128,
  kana: 256,
  common: 512,
  noun: 1024,
  suf: 2048,
  'usual-kana': 4096,
};

/** Particles a collocation is filed under; は and も hide the case of the noun they mark, so both file under は. */
export function collocationParticle(text: string): string | undefined {
  if (text === 'は' || text === 'も') return 'は';
  return ['を', 'に', 'が', 'で', 'から', 'と', 'へ', 'まで'].includes(text) ? text : undefined;
}

export const collocationKey = (noun: string, particle: string, verbKana: string) =>
  `${noun}\u0000${particle}\u0000${verbKana}`;

/** One JMdict word under a kanji spelling: the kana readings that apply to that spelling, in JMdict order. The
 * first is the one shown for the spelling (`RubyTextHelper.FormReading`). */
export interface WordReadings {
  id: number;
  common: boolean;
  /** Hiragana, in form order. */
  kana: readonly string[];
}

/** Words as a reader meets them: the common ones first, then the oldest entries. */
export const commonFirst = (words: readonly WordReadings[]): WordReadings[] =>
  [...words].sort((a, b) => Number(b.common) - Number(a.common) || a.id - b.id);

/** One JMdict word's forms in index order (`ReadingIndex` is this index), for resolving pins. */
export interface WordForm {
  text: string;
  kana: boolean;
  /** For a kana form: the kanji spellings it applies to, `*` for all. */
  appliesTo?: readonly string[];
}

/** The words the combine stages may form, keyed by spelling with katakana folded to hiragana. */
export interface Lexicon {
  /** Whether some word is spelled `key`. Kanji stay as they are; katakana match their hiragana. */
  has(key: string): boolean;
  /** Whether some word spelled `key` has a sense of this class. */
  hasClass(key: string, cls: LexClass): boolean;
  /** The JMdict words with the kanji spelling `key`, as written (no folding), with their readings of it. */
  readingsOf(key: string): readonly WordReadings[];
  /** The reading (hiragana) of a pinned word's form, resolving `PreMatchedWordId` +
   * `PreMatchedReadingIndex`: a kana form reads as itself, a kanji form as its first applicable kana form, no index
   * as the word's first kana form. Undefined for a word the lexicon was not given. */
  formReading(wordId: number, formIdx?: number): string | undefined;
  /** The verb our corpus writes after this noun and particle when the verb is read `verbKana` (ピアノ, を, ひく → 弾く):
   * `dict.collocation`, mined by the frequency job. Undefined when there is no clear winner. */
  collocation(noun: string, particle: string, verbKana: string): string | undefined;
}

/** Whether a kana reading belongs on this kanji spelling. Missing `appliesTo` means every spelling. */
export function kanaAppliesTo(kana: Pick<WordForm, 'appliesTo'>, kanjiText: string | undefined): boolean {
  return !kanjiText || !kana.appliesTo || kana.appliesTo.includes('*') || kana.appliesTo.includes(kanjiText);
}

/** {@link Lexicon.formReading} over one word's forms. */
export function readingOfForm(forms: readonly WordForm[], formIdx?: number): string | undefined {
  const form = formIdx === undefined ? undefined : forms[formIdx];
  if (form?.kana) return toHiragana(form.text);
  const first = forms.find((candidate) => candidate.kana && kanaAppliesTo(candidate, form?.text));
  return first ? toHiragana(first.text) : undefined;
}

/** `id,common,kana,kana…` of each word, one after another with `;`. No kana spelling has either sign in it. */
const packReadings = (words: readonly WordReadings[]): string =>
  words.map(({ id, common, kana }) => [id, common ? 1 : 0, ...kana].join(',')).join(';');

function unpackReadings(packed: string | undefined): WordReadings[] {
  if (!packed) return [];
  return packed.split(';').map((word) => {
    const [id, common, ...kana] = word.split(',');
    return { id: Number(id), common: common === '1', kana };
  });
}

export class InMemoryLexicon implements Lexicon {
  private readonly masks = new Map<string, number>();
  /** The words of each kanji spelling, packed (see {@link packReadings}): as objects they take three times the memory. */
  private readonly readings = new Map<string, string>();
  private readonly words = new Map<number, readonly WordForm[]>();
  private readonly collocations = new Map<string, string>();

  /** `classes` tags some keys with their classes; a key there need not also be in `keys`. */
  constructor(keys: Iterable<string>, classes: Partial<Record<LexClass, Iterable<string>>> = {}) {
    for (const key of keys) this.add(key, 0);
    for (const [cls, tagged] of Object.entries(classes) as Array<[LexClass, Iterable<string>]>) {
      for (const key of tagged) this.add(key, CLASS_BITS[cls]);
    }
  }

  /** Adds a key with a class bitmask (see {@link classMask}). */
  add(key: string, mask: number): void {
    const folded = toHiragana(key);
    this.masks.set(folded, (this.masks.get(folded) ?? 0) | mask);
  }

  get size(): number {
    return this.masks.size;
  }

  has(key: string): boolean {
    return this.masks.has(toHiragana(key));
  }

  hasClass(key: string, cls: LexClass): boolean {
    return ((this.masks.get(toHiragana(key)) ?? 0) & CLASS_BITS[cls]) !== 0;
  }

  /** Adds a word's readings under each of its kanji spellings; with `keepForms`, also its forms for
   * {@link formReading}. Kana forms without `appliesTo` apply to every kanji spelling. */
  addWord(id: number, forms: readonly WordForm[], { common = false, keepForms = false } = {}): void {
    for (const form of forms) {
      if (form.kana) continue;
      const kana = forms
        .filter((other) => other.kana && kanaAppliesTo(other, form.text))
        .map((other) => toHiragana(other.text));
      if (kana.length === 0) continue;
      const list = this.readingsOf(form.text);
      if (!list.some((entry) => entry.id === id))
        this.readings.set(form.text, packReadings([...list, { id, common, kana }]));
    }
    if (keepForms) this.words.set(id, forms);
  }

  readingsOf(key: string): readonly WordReadings[] {
    return unpackReadings(this.readings.get(key));
  }

  addCollocation(noun: string, particle: string, verbKana: string, verb: string): void {
    this.collocations.set(collocationKey(noun, particle, verbKana), verb);
  }

  collocation(noun: string, particle: string, verbKana: string): string | undefined {
    return this.collocations.get(collocationKey(noun, particle, verbKana));
  }

  formReading(wordId: number, formIdx?: number): string | undefined {
    const forms = this.words.get(wordId);
    return forms ? readingOfForm(forms, formIdx) : undefined;
  }
}

/** The class bits of a list of JMdict POS tags, following `PosMapper.FromJmDict`. */
export function classMask(tags: readonly string[]): number {
  let mask = 0;
  for (const tag of tags) {
    if (tag === 'exp') mask |= CLASS_BITS.exp;
    else if (tag.startsWith('v') && tag !== 'vulg' && tag !== 'vet' && tag !== 'vidg') mask |= CLASS_BITS.verb;
    else if (tag === 'adj-i' || tag === 'adj-ix') mask |= CLASS_BITS['adj-i'];
    else if (tag === 'adj-na') mask |= CLASS_BITS['adj-na'];
    else if (tag === 'adv') mask |= CLASS_BITS.adv;
    else if (tag === 'prt') mask |= CLASS_BITS.prt;
    else if (tag === 'conj') mask |= CLASS_BITS.conj;
    else if (tag === 'aux' || tag === 'aux-v' || tag === 'aux-adj') mask |= CLASS_BITS.aux;
    else if (tag === 'suf' || tag === 'n-suf') mask |= CLASS_BITS.suf;
    else if (tag === 'n' || tag === 'pn' || tag === 'num' || tag.startsWith('n-')) mask |= CLASS_BITS.noun;
  }
  return mask;
}

/** The weekly dictionary refresh invalidates the process that ran it; this bounds how stale the others can be. */
const LEXICON_TTL_MS = 24 * 60 * 60 * 1000;

interface LoadedLexicon {
  /** The lexicon being served. */
  current: Promise<Lexicon>;
  /** When it was read, or last found up to date. */
  loadedAt: number;
  /** The dictionary version it was read from. */
  version?: string;
  /** A reload under way; `current` keeps serving until it lands. */
  reloading?: Promise<Lexicon>;
  stale?: boolean;
}

const loaded = new WeakMap<DataSource, LoadedLexicon>();

/**
 * Every spelling of an active JMdict word (`dict.lookup` holds each form and its hiragana), with the POS classes of
 * the word's senses. About 600k keys, read once per data source and re-read in the background after a dictionary
 * import; once a day it also checks whether another process changed the dictionary, since re-reading it blocks this
 * one for seconds. Parsing keeps the previous copy until the new one is ready.
 */
export function loadLexicon(dataSource: DataSource): Promise<Lexicon> {
  const entry = loaded.get(dataSource);
  if (!entry) {
    const current = dictionaryVersion(dataSource).then((version) => {
      fresh.version = version;
      return readLexicon(dataSource);
    });
    const fresh: LoadedLexicon = { current, loadedAt: Date.now() };
    loaded.set(dataSource, fresh);
    current.catch(() => loaded.delete(dataSource));
    return current;
  }
  if (!entry.reloading && (entry.stale || Date.now() - entry.loadedAt > LEXICON_TTL_MS)) {
    const reloading = reloadLexicon(dataSource, entry);
    entry.reloading = reloading;
    reloading.then(
      () => {
        entry.current = reloading;
        entry.loadedAt = Date.now();
        entry.stale = false;
        entry.reloading = undefined;
      },
      () => {
        // Keep serving the old copy; the next call tries again.
        entry.reloading = undefined;
      },
    );
  }
  return entry.current;
}

async function reloadLexicon(dataSource: DataSource, entry: LoadedLexicon): Promise<Lexicon> {
  const version = await dictionaryVersion(dataSource);
  if (!entry.stale && version === entry.version) return entry.current;
  const lexicon = await readLexicon(dataSource);
  entry.version = version;
  return lexicon;
}

/** Re-read the lexicon on next use, after an import changed `dict.*`. */
export function invalidateLexicon(dataSource: DataSource): void {
  const entry = loaded.get(dataSource);
  if (entry) entry.stale = true;
}

/** Words read per step. All of JMdict at once ran the web process out of heap: the rows hold several times what stays. */
const READ_BATCH_WORDS = 5_000;

async function readLexicon(dataSource: DataSource): Promise<Lexicon> {
  const lexicon = new InMemoryLexicon([]);
  let after = 0;
  for (;;) {
    const ids: Array<{ id: number }> = await dataSource.query(
      `SELECT w.id FROM dict.word w
        WHERE w.source = 'jmdict' AND w.active AND w.id > $1
        ORDER BY w.id LIMIT $2`,
      [after, READ_BATCH_WORDS],
    );
    const last = ids.at(-1)?.id;
    if (last === undefined) break;
    // One after another: each answer can be let go before the next one arrives.
    await addKeys(lexicon, dataSource, after, last);
    await addFlags(lexicon, dataSource, after, last);
    await addWords(lexicon, dataSource, after, last);
    if (ids.length < READ_BATCH_WORDS) break;
    after = last;
  }
  for (const row of await readUsualKana(dataSource)) lexicon.add(row.key, CLASS_BITS['usual-kana']);
  for (const row of await readCollocations(dataSource))
    lexicon.addCollocation(row.noun, row.particle, row.verb_kana, row.verb);
  return lexicon;
}

/** Every active JMdict word that has a kanji spelling, with its forms in index order (kana forms keep the spellings
 * they apply to; JMdict's no-kanji readings have none and so apply to no spelling). */
async function addWords(lexicon: InMemoryLexicon, dataSource: DataSource, after: number, last: number): Promise<void> {
  const words: Array<{ id: number; common: boolean; forms: Array<[string, boolean, string[]]> }> =
    await dataSource.query(
      `SELECT w.id, w.common, json_agg(json_build_array(f.text, f.kana, f.applies_to_kanji) ORDER BY f.idx) AS forms
       FROM dict.word w
       JOIN dict.form f ON f.word_id = w.id AND f.active
      WHERE w.source = 'jmdict' AND w.active AND w.id > $1 AND w.id <= $2
      GROUP BY w.id
     HAVING bool_or(NOT f.kana)
      ORDER BY w.id`,
      [after, last],
    );
  for (const word of words) {
    lexicon.addWord(
      word.id,
      word.forms.map(([text, kana, appliesTo]) => ({ text, kana, appliesTo: kana ? appliesTo : undefined })),
      { common: word.common, keepForms: PINNED_WORD_IDS.has(word.id) },
    );
  }
}

/** Spellings of common words, and the kana spellings of words written in kana (no kanji spelling, or a `uk` sense).
 * Katakana spellings fold to the hiragana key when added. */
async function addFlags(lexicon: InMemoryLexicon, dataSource: DataSource, after: number, last: number): Promise<void> {
  const flagged: Array<{ key: string; kana: boolean; common: boolean }> = await dataSource.query(
    `SELECT f.text AS key,
            bool_or(f.kana AND (
              NOT EXISTS (SELECT 1 FROM dict.form k WHERE k.word_id = w.id AND k.active AND NOT k.kana)
              OR EXISTS (SELECT 1 FROM dict.sense s WHERE s.word_id = w.id AND 'uk' = ANY(s.misc)))) AS kana,
            bool_or(w.common) AS common
       FROM dict.form f
       JOIN dict.word w ON w.id = f.word_id AND w.source = 'jmdict' AND w.active
      WHERE f.active AND w.id > $1 AND w.id <= $2
      GROUP BY f.text`,
    [after, last],
  );
  for (const row of flagged)
    if (row.kana || row.common)
      lexicon.add(row.key, (row.kana ? CLASS_BITS.kana : 0) | (row.common ? CLASS_BITS.common : 0));
}

/** Kana verb spellings whose most frequent verb (our corpus rank, then JMdict's common flag) has a `uk` sense. */
async function readUsualKana(dataSource: DataSource): Promise<Array<{ key: string }>> {
  return dataSource.query(
    `SELECT key FROM (
       SELECT DISTINCT ON (f.text) f.text AS key,
              EXISTS (SELECT 1 FROM dict.sense s WHERE s.word_id = w.id AND 'uk' = ANY(s.misc)) AS uk
         FROM dict.form f
         JOIN dict.word w ON w.id = f.word_id AND w.source = 'jmdict' AND w.active
         LEFT JOIN dict.frequency q ON q.word_id = w.id
        WHERE f.kana AND f.active
          AND EXISTS (SELECT 1 FROM dict.sense v, unnest(v.pos) p WHERE v.word_id = w.id AND p LIKE 'v%')
        ORDER BY f.text, q.rank NULLS LAST, w.common DESC, w.id
     ) top
     WHERE uk`,
  );
}

/** The collocations (`dict.collocation`), one per key: our corpus's row where it has one, else the imported one.
 * None until the frequency job or the importer has run. */
async function readCollocations(
  dataSource: DataSource,
): Promise<Array<{ noun: string; particle: string; verb_kana: string; verb: string }>> {
  return dataSource.query(
    `SELECT DISTINCT ON (noun, particle, verb_kana) noun, particle, verb_kana, verb
       FROM dict.collocation
      ORDER BY noun, particle, verb_kana, source = 'corpus' DESC`,
  );
}

/** Every spelling, with the classes of the words written so. */
async function addKeys(lexicon: InMemoryLexicon, dataSource: DataSource, after: number, last: number): Promise<void> {
  const rows: Array<{ key: string; pos: string[] | null }> = await dataSource.query(
    `WITH word_pos AS (
       SELECT w.id, array_agg(DISTINCT p) FILTER (WHERE p IS NOT NULL) AS pos
         FROM dict.word w
         LEFT JOIN dict.sense s ON s.word_id = w.id AND s.lang = 'eng'
         LEFT JOIN LATERAL unnest(s.pos) AS p ON true
        WHERE w.source = 'jmdict' AND w.active AND w.id > $1 AND w.id <= $2
        GROUP BY w.id
     )
     SELECT l.key, wp.pos
       FROM word_pos wp
       JOIN dict.lookup l ON l.word_id = wp.id`,
    [after, last],
  );
  for (const row of rows) lexicon.add(row.key, classMask(row.pos ?? []));
}
