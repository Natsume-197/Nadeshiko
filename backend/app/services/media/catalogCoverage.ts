import type { DataSource } from 'typeorm';
import { logger } from '@config/log';
import { TITLE_WORDS } from './storedFigures';
import { pct1 } from './titleComprehension';
import type { TitleWords } from './titleWords';

interface HeldTitle {
  /** When its row was stored; another time means another row. */
  storedAt: string;
  /** Each word as its place in `places`. */
  words: Uint32Array;
  sentences: Uint32Array;
}

/** What a reader knows of a title, each out of 100. */
export interface TitleCoverage {
  /** Of its words as often as they are said. */
  knownWordPct: number;
  /** Of its different words. */
  uniqueWordPct: number;
}

const KNOWN = 1;
const IGNORED = 2;
/** Rows read at once, so that parsing them never holds other requests for long. */
const READ_AT_ONCE = 25;

/**
 * A reader's coverage of every title at once, for the bar of a title wherever titles are listed, and to order and filter
 * the whole catalogue by it. It has two of the figures of `mediaComprehension`, added up from each title's stored words (`TITLE_WORDS`), which every process keeps in
 * memory: about 40 kB per title. Asking the index would read every sentence of the catalogue for each reader and each
 * change of their vocabulary.
 */
export class CatalogCoverage {
  private titles = new Map<number, HeldTitle>();
  /** Every word said in the catalogue, numbered in a row, so a reader's words are looked up once and not per title. */
  private places = new Map<number, number>();
  private checkedAt = Number.NEGATIVE_INFINITY;
  private reading: Promise<void> | null = null;

  constructor(private readonly checkEveryMs = 5 * 60 * 1000) {}

  /** Reads the words of the catalogue ahead of the first reader. */
  prepare(ds: DataSource): Promise<void> {
    return this.upToDate(ds);
  }

  /** The coverage per title id, of every title or `only` of some. A title with no words to count, or not
   * stored yet, is left out. */
  async of(
    ds: DataSource,
    { knownSet, ignoredSet }: { knownSet: ReadonlySet<number>; ignoredSet: ReadonlySet<number> },
    only?: readonly number[],
  ): Promise<Map<number, TitleCoverage>> {
    await this.upToDate(ds);
    const reader = new Uint8Array(this.places.size);
    for (const [word, place] of this.places) {
      if (ignoredSet.has(word)) reader[place] = IGNORED;
      else if (knownSet.has(word)) reader[place] = KNOWN;
    }
    const coverage = new Map<number, TitleCoverage>();
    for (const mediaId of only ?? this.titles.keys()) {
      const title = this.titles.get(mediaId);
      if (!title) continue;
      const { words, sentences } = title;
      let [known, rated, uniqueKnown, unique] = [0, 0, 0, 0];
      for (let i = 0; i < words.length; i++) {
        const state = reader[words[i] ?? 0];
        if (state === IGNORED) continue;
        const count = sentences[i] ?? 0;
        rated += count;
        unique += 1;
        if (state !== KNOWN) continue;
        known += count;
        uniqueKnown += 1;
      }
      if (rated > 0)
        coverage.set(mediaId, { knownWordPct: pct1(known, rated), uniqueWordPct: pct1(uniqueKnown, unique) });
    }
    return coverage;
  }

  /** Only the first reader after a start waits for the rows; later changes are read in the background. */
  private async upToDate(ds: DataSource): Promise<void> {
    if (Date.now() - this.checkedAt < this.checkEveryMs) return;
    this.reading ??= this.read(ds).finally(() => {
      this.reading = null;
    });
    if (this.titles.size === 0) return this.reading;
    this.reading.catch((err) => logger.warn({ err }, 'Could not refresh the words of the catalogue'));
  }

  private async read(ds: DataSource): Promise<void> {
    const rows: Array<{ id: number; at: string }> = await ds.query(
      `SELECT media_id AS id, computed_at::text AS at FROM "MediaStoredFigures" WHERE kind = $1 AND part = ''`,
      [TITLE_WORDS.kind],
    );
    const stored = new Set(rows.map(({ id }) => id));
    for (const id of this.titles.keys()) if (!stored.has(id)) this.titles.delete(id);
    const changed = rows.filter(({ id, at }) => this.titles.get(id)?.storedAt !== at).map(({ id }) => id);
    for (let i = 0; i < changed.length; i += READ_AT_ONCE) {
      const batch: Array<{ id: number; at: string; data: TitleWords }> = await ds.query(
        `SELECT media_id AS id, computed_at::text AS at, data FROM "MediaStoredFigures"
          WHERE kind = $1 AND part = '' AND media_id = ANY($2)`,
        [TITLE_WORDS.kind, changed.slice(i, i + READ_AT_ONCE)],
      );
      for (const { id, at, data } of batch) {
        this.titles.set(id, {
          storedAt: at,
          words: Uint32Array.from(data.ids, (word) => this.placeOf(word)),
          sentences: Uint32Array.from(data.sentences),
        });
      }
    }
    this.checkedAt = Date.now();
  }

  private placeOf(word: number): number {
    let place = this.places.get(word);
    if (place === undefined) {
      place = this.places.size;
      this.places.set(word, place);
    }
    return place;
  }
}

export const catalogCoverage = new CatalogCoverage();
