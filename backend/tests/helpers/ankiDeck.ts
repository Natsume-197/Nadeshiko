import { createHash, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type {
  AddonDeck,
  AnkiDeckAnswer,
  AnkiDeckAnswerToWrite,
  AnkiDeckMissing,
  AnkiDeckRow,
  AnkiDeckSession,
  AnkiDeckState,
  AnkiDeckView,
  AnkiFileMark,
  AnkiListedCard,
  AnkiLogRow,
} from '@brigadasos/nadeshiko-shared/ankiDeck';
import { applyReview, givenInterval, type StudyRating } from '@brigadasos/nadeshiko-shared/study';
import { buildApplication } from '@config/application';
import { router } from '@config/routes';
import type { User } from '@app/models';
import { ApiPermission, AuthType } from '@app/models/ApiPermission';
import { PART_MS } from '@app/services/anki/deck/log';
import type { StudySettings } from '@app/services/study/settings';
import { request } from './http';
import { TestDataSource } from './setup';
import { DAY } from './studyFixtures';

/** The decks of a reader's Anki: the site as they see it, and the add-on that brings them. */

export const sha = (text: string) => createHash('sha1').update(text).digest('hex');
export const sql = (query: string, values: unknown[] = []) => TestDataSource.query(query, values);

/** Whose session the site has. `others` are more readers with an Anki of their own. */
export const who = { others: [] } as unknown as { signedIn: User; others: User[]; impersonatedBy?: string };

export const app = buildApplication({
  rateLimit: false,
  beforeRoutes: [
    (req, _res, next) => {
      // The add-on comes with the number of its key; the site with its session.
      const id = req.get('X-Key');
      req.user = who.others.find((user) => req.get('X-User') === String(user.id)) ?? who.signedIn;
      req.auth = (
        id
          ? { type: AuthType.API_KEY, apiKey: { id, permissions: [ApiPermission.USE_ANKI_ADDON] } }
          : { type: AuthType.SESSION, impersonatedBy: who.impersonatedBy }
      ) as never;
      next();
    },
  ],
  mountRoutes: (instance) => {
    instance.use('/', router);
  },
});

export const site = {
  get: () => request(app).get('/v1/user/anki/deck'),
  put: (body: object) => request(app).put('/v1/user/anki/deck').send(body),
  patch: (body: object) => request(app).patch('/v1/user/anki/deck').send(body),
  post: (path: string, body: object = {}) => request(app).post(`/v1/user/anki/deck/${path}`).send(body),
};
export const views = async (): Promise<AnkiDeckView[]> => ((await site.get()).body as AnkiDeckState).decks;
/** The first one, for who has no other. */
export const view = async (): Promise<AnkiDeckView> => (await views())[0] as AnkiDeckView;
/** The deck here that has one of their Anki. */
const deckWith = async (deck: number): Promise<number | undefined> =>
  (await sql(`SELECT id FROM "StudyDeck" WHERE anki_deck_id = $1`, [deck]))[0]?.id;
/** As when its Anki has not come for months. */
export const stop = async (deck?: number) =>
  sql(`UPDATE "AnkiDeck" SET status = 'paused' WHERE id = $1`, [deck ?? (await view()).id]);
export const resume = async () => site.patch({ deck: (await view()).id });
/** The reader deletes the deck of theirs that has this one. */
export const remove = async (lose = false, deck?: number) =>
  request(app)
    .delete(`/v1/user/study/decks/${await deckWith(deck ?? (await view()).id)}`)
    .send({ lose });
/** `deck` is one of their Anki: the site asks for the one of theirs that it goes in. */
export async function session(
  have: number[] = [],
  deck?: number,
): Promise<AnkiDeckSession & { settings: StudySettings }> {
  return (await site.post('session', { have, deck: deck && (await deckWith(deck)) })).body;
}

/** An Anki that is linked. */
export async function linkAnki(user: User, decks = ['Core', 'Mining'], more: { main?: string; fsrs?: boolean } = {}) {
  const [{ id: key }] = await sql(`INSERT INTO "apikey" (key, "referenceId") VALUES ($1, $2) RETURNING id::text`, [
    randomUUID(),
    String(user.id),
  ]);
  const [{ id }] = await sql(
    `INSERT INTO "AnkiLink" (user_id, key_id, about, collection) VALUES ($1, $2, '{}', $3) RETURNING id`,
    [user.id, key, JSON.stringify({ decks, noteTypes: [], ...more })],
  );
  const ask = (method: 'get' | 'post' | 'put') => (path: string, body?: object) =>
    request(app)
      [method](`/v1/addon${path}`)
      .set({ 'X-Key': key, 'X-User': String(user.id) })
      .send(body);
  /** A line that says which files come, and then all of them. */
  const files = (path: string, line: object, contents: readonly Buffer[]) =>
    request(app)
      .post(`/v1/addon${path}`)
      .set({ 'X-Key': key, 'X-User': String(user.id), 'Content-Type': 'application/octet-stream' })
      .send(Buffer.concat([Buffer.from(`${JSON.stringify(line)}\n`), ...contents]));
  const asked = async () => (await ask('get')('/state')).body.decks as AddonDeck[];
  const deck = async () => (await asked())[0] as AddonDeck;
  return { id: id as string, get: ask('get'), post: ask('post'), put: ask('put'), files, decks: asked, deck };
}
export type Anki = Awaited<ReturnType<typeof linkAnki>>;

/** The end of the study day in course, for a computer in UTC whose days begin at 4. */
export const endOfToday = () => (Math.floor((Date.now() - 4 * 3_600_000) / DAY) + 1) * DAY + 4 * 3_600_000;
export const TODAY = 1000;
export const STYLE = '.card { color: red }';
export const PRESET = { fsrsParams6: [], desiredRetention: 0.9, new: { delays: [1, 10] }, lapse: { delays: [10] } };

export interface Given {
  /** Its name in Anki, and its number there. */
  name?: string;
  ankiId?: number;
  /** Cards of each day: a number is a review, and with an n after it, new. */
  days?: Array<Array<number | `${number}n`>>;
  text?: (id: number) => string;
  css?: string;
  files?: AnkiFileMark[];
  lastReview?: number;
  /** When it was sent. */
  daysAgo?: number;
  /** Of the deck, in place of its preset's. */
  reviewLimit?: number;
  newLimit?: number;
  newCardsIgnoreReviewLimit?: boolean;
  loadBalancerEnabled?: boolean;
  preset?: object;
  /** The preset of a deck inside it, which comes before it. */
  presetInside?: object;
  /** Where its cards are, when that matters, and the buttons that were pressed. */
  rows?: AnkiDeckRow[];
  ratings?: number[];
}

export function deckOf({
  name = 'Mining',
  ankiId = 77,
  days = [[1, '2n', 3], [4]],
  text = (id) => `Card ${id}`,
  css = STYLE,
  files = [],
  lastReview,
  daysAgo = 0,
  reviewLimit,
  newLimit,
  newCardsIgnoreReviewLimit,
  loadBalancerEnabled,
  preset = PRESET,
  presetInside,
  rows,
  ratings = [20, 0, 200, 0],
}: Given) {
  const ids = [...new Set(days.flat())];
  const numberOf = (card: number | string) => Number.parseInt(String(card), 10);
  const cards = ids.map(numberOf).map((id) => {
    const drawn = { id, note: 1_000 + id, style: sha(css), front: text(id), back: `${text(id)}<hr>[anki:play:a:0]` };
    const sounds = { front: [], back: [`${id}.mp3`] };
    return { ...drawn, bodyClass: 'card card1', sounds, hash: sha(JSON.stringify([drawn, sounds])) };
  });
  const last = lastReview ?? Math.floor((Date.now() - 10 * DAY) / 1000);
  const usual = ids.map((card): AnkiDeckRow => {
    const id = numberOf(card);
    return typeof card === 'string'
      ? [id, ankiId, 0, 0, id, 0, 0, 0, 0, null, null, null]
      : [id, ankiId, 2, 2, TODAY, 10, 0, 4, 0, last, 12, 5];
  });
  return {
    styles: [{ hash: sha(css), css }],
    cards,
    files,
    snapshot: {
      name,
      ankiId,
      utcOffset: 0,
      dayStartHour: 4,
      today: TODAY - daysAgo,
      days: days.map((list, i) => ({ ends: endOfToday() + (i - daysAgo) * DAY, cards: list.map(numberOf) })),
      decks: [
        ...(presetInside ? [{ id: ankiId + 1, preset: presetInside, retention: null }] : []),
        { id: ankiId, preset, retention: null, reviewLimit, newLimit },
      ],
      newCardsIgnoreReviewLimit,
      loadBalancerEnabled,
      cards: rows ?? usual,
      ratings,
    },
  };
}

export const plan = async (anki: Anki, deck: number, { cards, styles, files }: ReturnType<typeof deckOf>) =>
  (
    await anki.post('/deck/plan', {
      deck,
      cards: cards.map(({ id, hash }) => [id, hash]),
      styles: styles.map(({ hash }) => hash),
      files,
    })
  ).body as AnkiDeckMissing;
/** What an add-on does in a turn: asks what is missing, sends it, and at the end says how the deck is. */
export async function sync(anki: Anki, given: Given = {}) {
  const { id } = (await anki.decks()).find(({ name }) => name === (given.name ?? 'Mining')) ?? (await anki.deck());
  const deck = deckOf(given);
  const missing = await plan(anki, id, deck);
  const cards = deck.cards.filter((card) => missing.cards.includes(card.id));
  if (cards.length > 0) {
    const styles = deck.styles.filter(({ hash }) => missing.styles.includes(hash));
    expect((await anki.put('/deck/cards', { deck: id, styles, cards })).status).toBe(204);
  }
  const { status } = await anki.put('/deck', { deck: id, ...deck.snapshot });
  return { status, id, missing };
}

/** The add-on tells which word each card has, all of them or a piece of the list. */
export const sendList = (anki: Anki, deck: number, cards: AnkiListedCard[], more: object = {}) =>
  anki.put('/deck/list', {
    deck,
    today: TODAY,
    ends: endOfToday(),
    after: null,
    until: null,
    cards,
    history: null,
    ...more,
  });

export const markOf = (n: number) => String(n).padStart(40, '0');
/** The add-on tells answers that Anki has. */
export async function sendLog(anki: Anki, deck: number, answers: AnkiLogRow[]) {
  const partOf = ([at]: AnkiLogRow) => Math.floor(at / PART_MS);
  const sent = [...new Set(answers.map(partOf))].map((part) => {
    const some = answers.filter((one) => partOf(one) === part);
    return { deck, part, mark: markOf(some.length), answers: some };
  });
  const marks = sent.map((one) => [one.part, one.mark, one.answers.length]);
  const { body } = await anki.post('/deck/log', { deck, parts: marks });
  for (const one of sent.filter(({ part }) => body.parts.includes(part))) await anki.put('/deck/log', one);
}

/** An answer as the page works it out. */
export async function answer(
  card: number,
  rating: StudyRating,
  more: Partial<AnkiDeckAnswer> = {},
): Promise<AnkiDeckAnswer> {
  const { cards, rules } = await session();
  const found = cards.find(({ id }) => id === card);
  const now = Date.now();
  const interval = found
    ? givenInterval(applyReview(found.schedule, rating, now, { rules: rules[found.rules]!, seed: String(card) }))
    : 7;
  const deck = found?.deck ?? (await view()).id;
  return { clientId: randomUUID(), card, deck, rating, reviewedAt: now, durationMs: 3_000, interval, ...more };
}
export const review = async (...reviews: AnkiDeckAnswer[]) => (await site.post('reviews', { reviews })).body.results;
export const claim = async (anki: Anki, all = true): Promise<AnkiDeckAnswerToWrite[]> =>
  (await anki.post('/deck/answers/claim', { all })).body.answers;
export const done = (anki: Anki, results: object[]) => anki.post('/deck/answers/done', { results });
