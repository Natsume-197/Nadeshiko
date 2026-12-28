import type { DataSource } from 'typeorm';
import { studyCardKey } from '@brigadasos/nadeshiko-shared/study';
import type { Welcome, WelcomeScene } from '@brigadasos/nadeshiko-shared/welcomeApi';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { logger } from '@config/log';
import { CategoryType } from '@app/models';
import { DEFAULT_FILTERS } from '@app/services/search/segmentDocument/searchInputs';
import { SegmentQuery } from '@app/services/search/segmentDocument/SegmentQuery';
import { isSuccessfulMsearchItem } from '@app/services/search/segmentDocument/errors';
import { pickScenes, type SceneReader, type SceneRequest, type StudyScene } from '@app/services/study/scenes';
import { GREETINGS, SEARCHED, WORD_POOL } from './pool';

/**
 * What the welcome shows before it knows anything of the reader: the words of the test, each in a real scene, and the
 * scenes of its other screens. It is the same for everybody, so it is built once and kept.
 */

type Text = Record<'en' | 'es', string>;
/** A scene in every language the subtitles have. */
type Line = Omit<WelcomeScene, 'translation'> & { translation: Text };

interface Kept {
  words: Array<Omit<Welcome['words'][number], 'meaning' | 'scene'> & { meaning: Text; scene: Line }>;
  greetings: Array<{ romaji: string; scene: Line }>;
  searches: Array<{ word: string; reading: string; meaning: string; scenes: Line[] }>;
}

/** The other words of a scene are among these, the most common ones, whenever there is one like that. */
const COMMON_RANK = 3_000;
/** Words looked up at once. */
const BATCH = 20;
/** Scenes read of each word, to leave out what is not for everybody and not to repeat a show. */
const SCENES_READ = 6;
/** Longer ones do not fit on a phone with their picture. */
const MOST_CHARACTERS = 45;
const SEARCH_SCENES = 2;
const GREETINGS_SHOWN = 3;
/** Kept this long; then the next one to ask still gets these while others are found. */
const FRESH_MS = 6 * 60 * 60_000;

/** The sentence cut around the word, or null if it cannot be coloured. */
export function lineOf({ segment, wordTokens }: Pick<StudyScene, 'segment' | 'wordTokens'>): Line | null {
  const { content, tokens } = segment.textJa;
  const token = tokens?.[wordTokens[0] ?? -1];
  if (!token || content.slice(token.b, token.e) !== token.s) return null;
  return {
    id: segment.publicId,
    show: segment.mediaPublicId,
    before: content.slice(0, token.b),
    said: content.slice(token.b, token.e),
    after: content.slice(token.e),
    translation: { en: segment.textEn.content, es: segment.textEs.content },
    image: segment.urls.imageUrl,
    audio: segment.urls.audioUrl,
  };
}

export const inLanguage = (line: Line, locale: 'en' | 'es'): WelcomeScene => ({
  ...line,
  translation: line.translation[locale],
});

/** Short, and nothing that somebody would not open on a bus. */
export const suitsAnybody = ({ segment }: Pick<StudyScene, 'segment'>): boolean =>
  segment.contentRating === 'SAFE' && segment.textJa.content.length <= MOST_CHARACTERS;

/** Somebody with no account of their own and every common word. */
async function anybody(db: DataSource): Promise<SceneReader> {
  const common: Array<{ word_id: number }> = await db.query(`SELECT word_id FROM dict.frequency WHERE rank <= $1`, [
    COMMON_RANK,
  ]);
  return {
    user: { id: 0, preferences: {} },
    vocabulary: { knownSet: new Set(common.map((row) => row.word_id)), ignoredSet: new Set() },
    familiar: new Set(),
  };
}

async function scenesOf(
  db: DataSource,
  requests: readonly SceneRequest[],
  reader: SceneReader,
): Promise<Map<string, StudyScene[]>> {
  const scenes = new Map<string, StudyScene[]>();
  for (let i = 0; i < requests.length; i += BATCH) {
    for (const [key, list] of await pickScenes(db, requests.slice(i, i + BATCH), reader)) {
      scenes.set(key, list.filter(suitsAnybody));
    }
  }
  return scenes;
}

/** The made-up word can take the place of the real one: it is written there as in the dictionary, and only once. */
const takesItsPlace = (word: string, line: Line): boolean =>
  line.said === word && !line.before.includes(word) && !line.after.includes(word);

/** Scenes where somebody says just this, shouted or not. */
async function greetingScenes(db: DataSource, reader: SceneReader): Promise<Kept['greetings']> {
  const everybody = SegmentQuery.buildCommonFilters({ ...DEFAULT_FILTERS, contentRating: ['SAFE'] });
  const found = await client.msearch<{ textJa: string }>({
    index: INDEX_NAME,
    searches: GREETINGS.flatMap(({ said }) => [
      {},
      {
        size: 30,
        track_total_hits: false,
        _source: ['textJa'],
        query: {
          bool: {
            filter: [
              ...everybody.filter,
              { match_phrase: { textJa: said } },
              { range: { characterCount: { lte: said.length + 2 } } },
            ],
            must_not: [...everybody.must_not, { term: { category: CategoryType.YOUTUBE } }],
          },
        },
      },
    ]),
  });
  const said = GREETINGS.flatMap((greeting, i) => {
    const item = found.responses[i];
    if (!isSuccessfulMsearchItem(item)) return [];
    const hit = item.hits.hits.find(
      ({ _source }) => (_source?.textJa ?? '').replace(/[^\p{Letter}ー]/gu, '') === greeting.said,
    );
    return hit ? [{ greeting, segmentId: Number(hit._id) }] : [];
  }).slice(0, GREETINGS_SHOWN);
  const scenes = await pickScenes(
    db,
    said.map(({ greeting, segmentId }) => ({ key: greeting.said, wordId: 0, segmentId, seed: 0 })),
    reader,
  );
  return said.flatMap(({ greeting: { said: ja, romaji, meaning } }) => {
    const segment = scenes.get(ja)?.[0]?.segment;
    if (!segment) return [];
    return [
      {
        romaji,
        scene: {
          id: segment.publicId,
          show: segment.mediaPublicId,
          before: segment.textJa.content,
          said: '',
          after: '',
          translation: meaning,
          image: segment.urls.imageUrl,
          audio: segment.urls.audioUrl,
        },
      },
    ];
  });
}

async function build(db: DataSource): Promise<Kept> {
  const [reader, rows] = await Promise.all([
    anybody(db),
    db.query(`SELECT word_id, rank FROM dict.frequency WHERE word_id = ANY($1::int[])`, [
      WORD_POOL.map(({ id }) => id),
    ]) as Promise<Array<{ word_id: number; rank: number }>>,
  ]);
  const ranks = new Map(rows.map((row) => [row.word_id, Number(row.rank)]));
  const seed = Math.floor(Date.now() / FRESH_MS);
  const asked = WORD_POOL.flatMap((word) => {
    const rank = ranks.get(word.id);
    return rank ? [{ ...word, rank, key: studyCardKey(word.id, word.reading) }] : [];
  });
  const scenes = await scenesOf(
    db,
    asked.map(({ key, id }) => ({ key, wordId: id, seed, count: SCENES_READ })),
    reader,
  );
  const linesOf = (key: string) => (scenes.get(key) ?? []).flatMap((scene) => lineOf(scene) ?? []);

  // The best scene of each word, but not always from the same shows.
  const shown = new Map<string, number>();
  const words = asked.flatMap(({ key, madeUp, ...word }) => {
    const [best] = linesOf(key)
      .map((line, i) => ({
        line,
        cost: i + 2 * (shown.get(line.show) ?? 0) + (madeUp && !takesItsPlace(word.word, line) ? 1 : 0),
      }))
      .sort((a, b) => a.cost - b.cost);
    if (!best) return [];
    const { line } = best;
    shown.set(line.show, (shown.get(line.show) ?? 0) + 1);
    return [{ ...word, ...(madeUp && takesItsPlace(word.word, line) ? { madeUp } : {}), scene: line }];
  });
  const searches = SEARCHED.flatMap((id) => {
    const word = asked.find((one) => one.id === id);
    if (!word) return [];
    const lines = linesOf(word.key);
    const others = lines.filter((line, i) => lines.findIndex(({ show }) => show === line.show) !== i);
    const each = [...lines.filter((line) => !others.includes(line)), ...others].slice(0, SEARCH_SCENES);
    const { reading, meaning } = word;
    return each.length > 0 ? [{ word: word.word, reading, meaning: meaning.en, scenes: each }] : [];
  });
  return { words, greetings: await greetingScenes(db, reader), searches };
}

let kept: { at: number; value: Kept } | null = null;
let building: Promise<Kept> | null = null;

export function resetWelcomeWords(): void {
  kept = null;
  building = null;
}

async function load(db: DataSource): Promise<Kept> {
  if (kept && Date.now() - kept.at < FRESH_MS) return kept.value;
  building ??= build(db)
    .then((value) => {
      // Without scenes there was no index to ask: better to try again than to keep that for hours.
      if (value.words.length > 0) kept = { at: Date.now(), value };
      return value;
    })
    .finally(() => {
      building = null;
    });
  if (!kept) return building;
  building.catch((error: unknown) => logger.warn({ err: error }, 'The words of the welcome could not be renewed'));
  return kept.value;
}

export async function welcomeWords(db: DataSource, locale: 'en' | 'es'): Promise<Welcome> {
  const { words, greetings, searches } = await load(db);
  return {
    words: words.map((word) => ({
      ...word,
      meaning: word.meaning[locale],
      scene: inLanguage(word.scene, locale),
    })),
    greetings: greetings.map((one) => ({ ...one, scene: inLanguage(one.scene, locale) })),
    searches: searches.map((one) => ({ ...one, scenes: one.scenes.map((line) => inLanguage(line, locale)) })),
  };
}
