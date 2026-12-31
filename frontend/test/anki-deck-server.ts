import {
  type AnkiDeckAnswer,
  type AnkiDeckCard,
  type AnkiDeckRules,
  type AnkiDeckSession,
  type AnkiDeckState,
  type AnkiDeckView,
  givesWay,
} from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { AnkiKeptDeck } from '@brigadasos/nadeshiko-shared/ankiKept';
import { applyReview, countCards, newSchedule } from '@brigadasos/nadeshiko-shared/study';
import { studyDayOf } from '@brigadasos/nadeshiko-shared/studyDay';
import type { StudyImport } from '@brigadasos/nadeshiko-shared/studyImport';
import type { StudyOptions } from '../app/utils/study';
import type { Answer } from './fetch-from';
import { usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import { NOON, RULES as OURS, settings } from './study-fixtures';

/** Anki gives its dates with FSRS-6. */
export const ANKI_RULES = { ...OURS, weights: usualWeights(6) };

/** The number that a deck of their Anki has among the decks of the reader. */
export const deckWith = (anki: number): number => 100 + anki;

/** A deck on the site, as the reader sees it. */
export const deckView = (over: Partial<AnkiDeckView> = {}): AnkiDeckView => ({
  id: 5,
  name: 'Mining::日本語',
  status: 'ready',
  problems: {},
  sentAt: NOON - 3 * 3_600_000,
  waiting: 0,
  onHold: false,
  refused: 0,
  counts: { due: 0, learning: 0, fresh: 0, later: 0, done: 0 },
  minutes: 0,
  nextDueAt: null,
  tomorrow: { due: 0, fresh: 0 },
  until: '2026-03-16',
  cards: 650,
  onlyThere: 0,
  whole: true,
  leaving: null,
  ...over,
});

/** A card as Anki drew it. */
export const deckCard = (id: number, over: Partial<AnkiDeckCard> = {}): AnkiDeckCard => ({
  id,
  deck: 5,
  pass: 'pass-1',
  front: `<b>front ${id}</b>`,
  back: `<b>front ${id}</b><hr id=answer>back ${id}`,
  bodyClass: 'card card1',
  sounds: { front: [], back: [] },
  style: 'plain',
  rules: 0,
  schedule: newSchedule(),
  ...over,
});

/** The import that keeps a deck only here. */
const KEEPING = '90';
export const keptImport = (over: Partial<StudyImport> = {}): StudyImport => ({
  id: KEEPING,
  source: 'anki',
  status: 'applying',
  createdAt: NOON,
  cards: 650,
  received: 650,
  progress: 0,
  found: null,
  settings: null,
  error: null,
  kept: 'Mining::日本語',
  ...over,
});

const dayOf = (at: number) => studyDayOf(at, OURS.timeZone, OURS.dayStartHour);

/** The reader's side of `/v1/user/anki/deck`, in memory. `answer` says nothing of any other address. */
export function ankiDeckServer(deck: AnkiDeckView | null = null, cards: AnkiDeckCard[] = []) {
  const server = {
    decks: deck ? [deck] : [],
    /** The only one, for the tests that need no more. */
    get deck(): AnkiDeckView | null {
      return server.decks[0] ?? null;
    },
    set deck(view: AnkiDeckView | null) {
      server.decks = view ? [view] : [];
    },
    cards,
    kept: [] as AnkiKeptDeck[],
    names: ['Default', 'Mining::日本語', 'Core'],
    main: null as string | null,
    needsFsrs: false,
    rules: [ANKI_RULES] as AnkiDeckRules[],
    /** Reviews on each day of each deck. */
    load: {} as AnkiDeckSession['load'],
    settings: settings({ options: { buttons: 4 } as StudyOptions }),
    answers: [] as AnkiDeckAnswer[],
    /** Answers an Anki has come for. */
    taken: new Set<string>(),
    seen: [] as Array<{ method: string; path: string; body?: unknown }>,
    /** The status every request gets, or no reply with 0. */
    fails: (_method: string, _path: string): number | undefined => undefined,

    state(): AnkiDeckState {
      const { decks, kept, names, main, needsFsrs } = server;
      return { decks: decks.map((view) => server.view(view)), kept, names, main, needsFsrs };
    },
    view(view: AnkiDeckView): AnkiDeckView {
      if (view.status !== 'ready') return view;
      const own = server.cards.filter((card) => card.deck === view.id);
      const answers = server.answers.filter((answer) => answer.deck === view.id);
      const left = own.filter(({ schedule }) => dayOf(schedule.dueAt) <= dayOf(Date.now()));
      const later = left.filter(({ schedule }) => schedule.dueAt > Date.now());
      const { fresh, learning } = countCards(
        left.filter((card) => !later.includes(card)).map(({ schedule }) => schedule),
      );
      const counts = {
        due: left.length - later.length - fresh,
        learning,
        fresh,
        later: later.length,
        done: new Set(answers.map(({ card }) => card)).size,
      };
      return { ...view, waiting: answers.filter(({ clientId }) => !server.taken.has(clientId)).length, counts };
    },
    answer(method: string, address: string, body?: unknown): Answer | null {
      const path = /\/v1\/user\/anki\/deck(.*)$/.exec(address)?.[1];
      if (path === undefined) return null;
      const said = (body ?? {}) as Record<string, unknown>;
      server.seen.push({ method, path, ...(body === undefined ? {} : { body }) });
      const failure = server.fails(method, path);
      if (failure !== undefined) return { status: failure || 599 };
      const change = (id: unknown, over: Partial<AnkiDeckView>) => {
        server.decks = server.decks.map((view) => (view.id === id ? { ...view, ...over } : view));
      };
      if (method === 'PUT') {
        const name = String(said.name);
        const same = server.decks.find((view) => view.name === name);
        if (same) change(same.id, { status: 'asked', problems: {} });
        else {
          const id = 1 + Math.max(4, ...server.decks.map((view) => view.id));
          server.decks = [
            ...server.decks.filter((view) => !givesWay(view)),
            deckView({ id, name, status: 'asked', sentAt: null, until: null }),
          ];
        }
      } else if (method === 'PATCH') {
        change(said.deck, { status: 'ready', problems: {} });
      }
      if (path === '/keep') {
        const view = server.decks.find(({ id }) => id === said.deck);
        if (!view) return { status: 404 };
        change(view.id, { leaving: KEEPING });
        return { status: 202, body: { import: keptImport({ kept: view.name, cards: view.cards }) } };
      }
      if (method === 'DELETE') server.kept = server.kept.filter(({ id }) => path !== `/kept/${id}`);
      if (path === '/done') return { status: 204 };
      if (path === '/session') {
        const have = new Set(said.have as number[]);
        const ready = server.decks.filter(
          ({ id, status }) => status === 'ready' && [undefined, deckWith(id)].includes(said.deck as number),
        );
        const left = server.cards.filter(({ id, deck: of }) => ready.some((view) => view.id === of) && !have.has(id));
        return {
          status: 200,
          body: {
            ready: ready.length > 0,
            cards: structuredClone(left.slice(0, 12)),
            more: Math.max(0, left.length - 12),
            moreByKind: countCards(left.slice(12).map(({ schedule }) => schedule)),
            counts: ready[0] && server.view(ready[0]).counts,
            rules: server.rules,
            load: server.load,
            settings: server.settings,
            styles: { plain: '.card { color: teal }' },
            now: Date.now(),
          },
        };
      }
      if (path === '/reviews') {
        const results = (said.reviews as AnkiDeckAnswer[]).map((review) => server.save(review));
        return { status: 200, body: { results } };
      }
      if (path === '/undo') {
        const clientId = String(said.clientId);
        if (server.taken.has(clientId)) return { status: 409 };
        server.answers = server.answers.filter((review) => review.clientId !== clientId);
        return { status: 200, body: { undone: null } };
      }
      return { status: 200, body: structuredClone(server.state()) };
    },
    save(review: AnkiDeckAnswer) {
      const { clientId, card: id, rating, reviewedAt } = review;
      if (server.decks.length === 0) return { clientId, card: id, status: 'unknown', schedule: null };
      if (server.answers.some((one) => one.clientId === clientId)) {
        return { clientId, card: id, status: 'duplicate', schedule: null };
      }
      server.answers.push(review);
      const card = server.cards.find((one) => one.id === id);
      const rules = server.rules[card?.rules ?? 0];
      if (!card || !rules) return { clientId, card: id, status: 'saved', schedule: null };
      const schedule = applyReview(card.schedule, rating, reviewedAt, { rules, seed: String(id) });
      server.cards = server.cards.filter((one) => one !== card);
      if (schedule.state !== 'review') server.cards.push({ ...card, schedule });
      return { clientId, card: id, status: 'saved', schedule };
    },
  };
  return server;
}
