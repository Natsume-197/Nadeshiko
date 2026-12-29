import { randomUUID } from 'node:crypto';
import { CategoryType, ContentRating, Episode, Media, Segment, SegmentStatus, SegmentStorage } from '@app/models';
import { TitleCorpusBuilder } from '@app/services/media/titleInsights';
import { TestDataSource } from './setup';
import type { AnkiDeckDone, AnkiLogRow } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { RATING_FAILED, RATING_KNEW, type StudyRating } from '@brigadasos/nadeshiko-shared/study';
import {
  ANSWER_KINDS,
  type AnswerKind,
  type DeckSettings,
  type NewSource,
  type StudySourceTarget,
} from '@brigadasos/nadeshiko-shared/studyApi';
import { PART_MS, saveLogPart } from '@app/services/anki/deck/log';
import type { CardListing } from '@app/services/study/browse';
import { createDeck } from '@app/services/study/deckChanges';
import type { IncomingReview } from '@app/services/study/reviews';
import { readSourceOptions } from '@app/services/study/sourceOptions';

export interface SeedWord {
  id: number;
  kanji?: string[];
  kana: string[];
  gloss?: string;
  pos?: string[];
  jlpt?: number;
  rank?: number;
  source?: 'jmdict' | 'jmnedict';
}

/** All the cards, as their page opens. */
export const EVERY_CARD: CardListing = {
  q: '',
  kana: null,
  deck: null,
  source: null,
  filter: 'all',
  mark: null,
  from: null,
  sort: 'due',
  back: false,
};

/** Dictionary entries, inside the test's transaction. */
export async function seedWords(words: readonly SeedWord[]): Promise<void> {
  for (const word of words) {
    await TestDataSource.query(`INSERT INTO dict.word (id, source, common) VALUES ($1, $2, true)`, [
      word.id,
      word.source ?? 'jmdict',
    ]);
    const forms = [
      ...(word.kanji ?? []).map((text) => ({ text, kana: false })),
      ...word.kana.map((text) => ({ text, kana: true })),
    ];
    for (const [idx, form] of forms.entries()) {
      await TestDataSource.query(
        `INSERT INTO dict.form (word_id, idx, text, kana, common) VALUES ($1, $2, $3, $4, true)`,
        [word.id, idx, form.text, form.kana],
      );
    }
    await TestDataSource.query(
      `INSERT INTO dict.sense (word_id, idx, lang, pos, glosses) VALUES ($1, 0, 'eng', $2, $3::jsonb)`,
      [word.id, word.pos ?? ['n'], JSON.stringify([{ text: word.gloss ?? 'word' }])],
    );
    if (word.jlpt) await TestDataSource.query(`INSERT INTO dict.jlpt VALUES ($1, $2)`, [word.id, word.jlpt]);
    if (word.rank) {
      await TestDataSource.query(`INSERT INTO dict.frequency VALUES ($1, 10, 1, $2)`, [word.id, word.rank]);
    }
  }
}

export const TABERU: SeedWord = {
  id: 1358280,
  kanji: ['食べる'],
  kana: ['たべる'],
  gloss: 'to eat',
  pos: ['v1'],
  jlpt: 5,
};
export const NOMU: SeedWord = {
  id: 1169870,
  kanji: ['飲む'],
  kana: ['のむ'],
  gloss: 'to drink',
  pos: ['v5m'],
  jlpt: 5,
};
export const KAO: SeedWord = { id: 1217090, kanji: ['顔'], kana: ['かお'], gloss: 'face' };
/** Usually written in kana, in either script. */
export const YABAI: SeedWord = { id: 1586840, kana: ['やばい', 'ヤバい'], gloss: 'dangerous', pos: ['adj-i'] };

export const keyOf = (word: SeedWord) => `${word.id}:${word.kana[0]}:reading`;

export const MINUTE = 60_000;
export const DAY = 86_400_000;

export function review(
  word: SeedWord,
  rating: StudyRating,
  reviewedAt: number,
  overrides: Partial<IncomingReview> = {},
): IncomingReview {
  return {
    clientId: randomUUID(),
    key: keyOf(word),
    rating,
    reviewedAt,
    durationMs: 4_000,
    segmentId: null,
    ...overrides,
  };
}
export const knew = (word: SeedWord, at: number, more?: Partial<IncomingReview>) => review(word, RATING_KNEW, at, more);
export const failed = (word: SeedWord, at: number, more?: Partial<IncomingReview>) =>
  review(word, RATING_FAILED, at, more);

/** A deck of a reader that learns from these, in this order. */
export async function seedDeck(
  userId: number,
  sources: readonly NewSource[] = [],
  { name = 'Deck', settings = {} }: { name?: string; settings?: DeckSettings } = {},
): Promise<{ deck: number; sources: number[] }> {
  const added = sources.map(({ options, ...target }) => ({
    target: target as StudySourceTarget,
    options: options ? readSourceOptions(options).options : null,
  }));
  const deck = await createDeck(TestDataSource, userId, { name, settings, sources: added });
  const rows: Array<{ id: number }> = await TestDataSource.query(
    `SELECT id FROM "StudySource" WHERE deck_id = $1 ORDER BY position`,
    [deck],
  );
  return { deck, sources: rows.map(({ id }) => id) };
}

/** What a deck of its own learns from. */
export async function seedSource(userId: number, source: NewSource): Promise<number> {
  const [id] = (await seedDeck(userId, [source])).sources;
  if (!id) throw new Error('The deck has no source');
  return id;
}

/** What the search answers about a title, and the lines read of it, when its subtitles say this, a sentence a line. */
export function subtitles(sentences: readonly SeedWord[][]) {
  const counts = new Map<number, number>();
  for (const sentence of sentences) for (const { id } of sentence) counts.set(id, (counts.get(id) ?? 0) + 1);
  const said = [...counts].map(([key, doc_count]) => ({ key, doc_count }));
  const lines = sentences.map((sentence, i) => ({
    _source: { publicId: `s${i}`, wordIds: sentence.map(({ id }) => id), startTimeMs: i },
  }));
  return {
    search: async (query: { aggs?: unknown }) =>
      query.aggs ? { aggregations: { words: { buckets: said } } } : { hits: { hits: lines } },
    corpus: async () => {
      const title = new TitleCorpusBuilder();
      for (const { _source } of lines) title.add(1, _source.wordIds);
      return title.build(new Map());
    },
    timeline: async () => ({ ids: Int32Array.from(lines.flatMap(({ _source }) => _source.wordIds)) }),
  };
}

/** A title with one episode and these sentences, in the database only. */
export async function seedTitle(sentences: readonly string[] = [], episode = 1) {
  const media = await Media.create({
    nameJa: 'アニメ',
    nameRomaji: 'Anime',
    nameEn: 'Anime',
    slug: `anime-${randomUUID()}`,
    airingFormat: 'TV',
    airingStatus: 'FINISHED',
    genres: [],
    storage: SegmentStorage.R2,
    startDate: '2024-01-01',
    studio: 'Studio',
    seasonName: 'WINTER',
    seasonYear: 2024,
    category: CategoryType.ANIME,
    segmentCount: sentences.length,
    version: '1',
    storageBasePath: '/test',
    hashSalt: 'salt',
  }).save();
  await Episode.insert({ mediaId: media.id, episodeNumber: episode, segmentCount: sentences.length });
  const segments: Segment[] = [];
  for (const [i, contentJa] of sentences.entries()) {
    const segment = Segment.create({
      uuid: randomUUID(),
      position: i + 1,
      status: SegmentStatus.ACTIVE,
      startTimeMs: i * 5000,
      endTimeMs: (i + 1) * 5000,
      contentJa,
      contentEn: 'sentence',
      contentEnMt: false,
      contentEs: 'frase',
      contentEsMt: true,
      contentRating: ContentRating.SAFE,
      ratingAnalysis: { scores: {}, tags: {} },
      storage: SegmentStorage.R2,
      hashedId: `hash-${media.id}-${i}`,
      episode,
      mediaId: media.id,
      storageBasePath: '/test',
    });
    segments.push(await segment.save());
  }
  return { media, segments };
}

/** More episodes of a title, whose sentences do not matter. */
export async function seedEpisodes(mediaId: number, numbers: number[], segmentCount = 5): Promise<void> {
  await Episode.insert(numbers.map((episodeNumber) => ({ mediaId, episodeNumber, segmentCount })));
}

/** A word of a deck of Anki: one of the dictionary, or what the card says. Without a `state` it is new there. */
export interface AnkiWord {
  word: SeedWord | string;
  state?: 0 | 1 | 2 | 3;
  days?: number;
  dueAt?: number;
  last?: number;
  lapses?: number;
  suspended?: boolean;
  /** Until tomorrow. */
  buried?: boolean;
  /** Its days, unless it says others. */
  stability?: number;
  /** Another card of the note of the one before. */
  second?: boolean;
}

/** A deck of a reader's Anki that they review here too, with the list of its words. Their cards are numbered from
 * `first`. */
export async function seedAnkiDeck(
  userId: number,
  words: readonly AnkiWord[],
  { status = 'ready', history = null as AnkiDeckDone[] | null, first = 1 } = {},
): Promise<number> {
  const [{ id }] = await TestDataSource.query(
    `INSERT INTO "AnkiDeck" (user_id, name, status, sent_at, history) VALUES ($1, 'Mining', $2, now(), $3) RETURNING id`,
    [userId, status, history && JSON.stringify(history)],
  );
  await TestDataSource.query(`INSERT INTO "StudyDeck" (user_id, name, anki_deck_id) VALUES ($1, 'Mining', $2)`, [
    userId,
    id,
  ]);
  for (const [
    i,
    { word, state = 0, days = 0, dueAt, last, lapses = 0, suspended = false, buried, stability = days, second = false },
  ] of words.entries()) {
    const known = typeof word === 'string' ? null : word;
    await TestDataSource.query(
      `INSERT INTO "AnkiEntry" (deck_id, card_id, note_id, main, word, reading, word_id, state, suspended, due_at,
                                last_review_at, interval_days, difficulty, reps, lapses, stability, buried_until)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
      [
        id,
        first + i,
        second ? first + i - 1 : first + i,
        !second,
        known ? (known.kanji?.[0] ?? known.kana[0]) : word,
        known ? known.kana[0] : word,
        known?.id ?? null,
        state,
        suspended,
        new Date(dueAt ?? (state === 0 ? i * 1000 : Date.now() + days * DAY)),
        last ? new Date(last) : null,
        days,
        state === 0 ? null : 5,
        state === 0 ? 0 : 4,
        lapses,
        state === 0 ? null : Math.max(1, stability),
        buried ? new Date(Date.now() + 3_600_000) : null,
      ],
    );
  }
  return id;
}

/** What Anki tells of a day with these answers: the kind of the card, the button, and how many there were. Each took three
 * seconds, was the first one of its card, and was given at nine. */
export function dayInAnki(
  day: number,
  answers: Array<[kind: AnswerKind, rating: StudyRating, count?: number]>,
  more: { words?: number; met?: number; ms?: number; learned?: number; hour?: number } = {},
): AnkiDeckDone {
  const buttons = new Array<number>(16).fill(0);
  for (const [kind, rating, count = 1] of answers) buttons[4 * ANSWER_KINDS.indexOf(kind) + rating - 1]! += count;
  const of = (kind: AnswerKind) => buttons.slice(4 * ANSWER_KINDS.indexOf(kind)).slice(0, 4);
  const sum = (counts: number[]) => counts.reduce((all, count) => all + count, 0);
  const [all, right] = [sum(buttons), sum(ANSWER_KINDS.flatMap((kind) => of(kind).slice(1)))];
  const { words = all, met = 0, ms = 3_000, learned = 0, hour = 9 } = more;
  const came = (['young', 'mature'] as const).flatMap((kind) => [sum(of(kind)), sum(of(kind).slice(1))]);
  return [
    ...[day, all, words, all * ms, met, ...came, learned],
    ...[buttons, ANSWER_KINDS.map((kind) => sum(of(kind)) * ms), all > 0 ? [[hour, all, right]] : []],
  ] as unknown as AnkiDeckDone;
}

/** An answer as Anki has it. */
export interface AnswerInAnki {
  at: number;
  card: number;
  ease?: number;
  interval?: number;
  last?: number;
  /** 0 learning, 1 a review, 2 learning again, 3 from a filtered deck, 4 a date set by hand. */
  type?: number;
  factor?: number;
}

/** What an Anki has told of every answer to one of its decks. */
export async function seedAnkiLog(userId: number, deck: number, given: readonly AnswerInAnki[]): Promise<void> {
  const parts = new Map<number, AnkiLogRow[]>();
  for (const { at, card, ease = 3, interval = 5, last = 2, type = 1, factor = 2_500 } of given.toSorted(
    (a, b) => a.at - b.at,
  )) {
    const part = Math.floor(at / PART_MS);
    parts.set(part, [...(parts.get(part) ?? []), [at, card, ease, interval, last, factor, 3_000, type]]);
  }
  for (const [part, answers] of parts) {
    await saveLogPart(TestDataSource, userId, { deck, part, mark: String(part).padStart(40, '0'), answers });
  }
}
