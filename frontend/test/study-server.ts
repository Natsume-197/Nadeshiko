import type { AnkiDeckState } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { applyReview, countCards, type StudyRules, type StudySchedule } from '@brigadasos/nadeshiko-shared/study';
import type { StudyAnswer, StudyCard, StudyDeck, StudyOptions, StudySession } from '../app/utils/study';
import { noteType, RULES, scene, settings, summary } from './study-fixtures';

/** The cards that a page has, and how many of each kind it asks for. */
interface Asked {
  have: string[];
  apart?: string[];
  limit?: number;
  reserve?: number;
  soon?: number;
}

/** The study API in memory: what it stored for each account, and how it answers while something is wrong. */
export class StudyServer {
  queue: StudyCard[] = [];
  /** New words beyond the ones of today: each takes the place of one that goes without an answer. */
  spares: StudyCard[] = [];
  /** The cards put away, with what took their places. */
  private away = new Map<string, { card: StudyCard; spare?: StudyCard }>();
  /** Reviews of tomorrow, for whoever asks for them today. */
  tomorrow: StudyCard[] = [];
  /** New words that wait while more reviews than these are left ("Stop new words"). */
  held: { cards: StudyCard[]; above: number } = { cards: [], above: Number.POSITIVE_INFINITY };
  schedules = new Map<string, StudySchedule>();
  accounts: Record<number, StudyAnswer[]> = { 7: [], 8: [] };
  /** Whose cookie the browser has. */
  signedIn = 7;
  calls: string[] = [];
  /** `offline`, or the status every request gets. */
  fault: 'offline' | number | null = null;
  /** The same for one call; `lost` does what it was asked and its reply never arrives. */
  faults: Record<string, 'offline' | 'lost' | number> = {};
  /** Cards a page may say it holds; more are refused. */
  tooMany = 200;
  /** What a call takes to reach the server, and what its reply takes to come back. */
  delays: Record<string, number> = {};
  replies: Record<string, number> = {};
  refuses: (answer: StudyAnswer) => boolean = () => false;
  bodies: Record<string, unknown[]> = {};
  scenes = [scene('scene-2'), scene('scene-3')];
  sceneParts: NonNullable<StudyCard['kanji']>['parts'] = undefined;
  /** Answers a day takes in each deck, when each one counts. */
  rooms: Record<number, number> = {};
  /** The decks of the reader, and the ones that decide something for themselves. */
  theirs: StudyDeck[] = [];
  decks: StudySession['decks'] = [];
  /** What draws the cards that came from Anki, by the number that each kind of note has. */
  noteTypes: Record<number, ReturnType<typeof noteType>> = { 1: noteType() };
  options: Partial<StudyOptions> = {};
  rules: StudyRules = RULES;
  /** The cards of their Anki that they answered today, which count with the ones here, and its decks. */
  answeredInAnki = () => 0;
  ankiDecks = (): AnkiDeckState => ({ decks: [], kept: [], names: [], main: null, needsFsrs: false });

  get saved() {
    return this.accounts[7] as StudyAnswer[];
  }

  fetch = async (
    url: string,
    { method = 'GET', body = {} }: { method?: string; body?: Record<string, unknown>; timeout?: number } = {},
  ) => {
    const call = `${method} ${url.replace('/v1/user/study', '')}`;
    const cookie = this.signedIn;
    if (this.delays[call]) await new Promise((resolve) => setTimeout(resolve, this.delays[call]));
    const fault = this.fault ?? this.faults[call];
    if (fault === 'offline') throw new TypeError('fetch failed');
    if (typeof fault === 'number') throw Object.assign(new Error('refused'), { status: fault });
    if (body.reader !== undefined && body.reader !== cookie)
      throw Object.assign(new Error('not yours'), { status: 403 });
    this.calls.push(call);
    (this.bodies[call] ??= []).push(body);
    const answered = { ...this.answer(call, body, cookie), ...(body.home ? { home: this.home(cookie) } : {}) };
    if (this.replies[call]) await new Promise((resolve) => setTimeout(resolve, this.replies[call]));
    if (fault === 'lost') throw new TypeError('fetch failed');
    return answered;
  };

  private roomsLeft(after: StudyCard[]): StudySession['rooms'] {
    const ofDeck = (cards: Array<{ deck?: number | null }>, deck: number) =>
      cards.filter((card) => card.deck === deck).length;
    return Object.fromEntries(
      Object.entries(this.rooms).map(([id, room]) => {
        const deck = Number(id);
        return [deck, { free: Math.max(0, room - ofDeck(this.saved, deck)), more: ofDeck(after, deck) }];
      }),
    );
  }

  private get waiting() {
    return this.queue.length > this.held.above ? this.queue : [...this.queue, ...this.held.cards];
  }

  private answer(call: string, body: Record<string, unknown>, reader: number) {
    if (call === 'POST /session') {
      const { have, apart = [], limit = 12, reserve = 0, soon = 0 } = body as unknown as Asked;
      if (have.length > this.tooMany) throw Object.assign(new Error('too many cards'), { status: 400 });
      const notHere = (cards: StudyCard[]) =>
        cards.filter(
          ({ key, deck }) => ![...have, ...apart].includes(key) && [undefined, deck].includes(body.deck as number),
        );
      const given = body.ahead === 20_522 ? [...this.waiting, ...this.tomorrow] : this.waiting;
      const spares = notHere(this.spares);
      // The page may have filled the places of the ones it is still to say that it put away.
      const free = given.filter(({ key, schedule }) => schedule.state === 'new' && apart.includes(key)).length;
      const filled = this.spares.filter(({ key }) => have.includes(key)).length;
      const left = [...notHere(given), ...spares.splice(0, Math.max(0, free - filled))];
      const [cards, after] = [left.slice(0, limit), left.slice(limit)];
      const later = this.queue.length > this.held.above ? notHere(this.held.cards) : [];
      return {
        cards,
        reserve: spares.slice(0, reserve),
        soon: after.length === 0 ? later.slice(0, soon) : [],
        counts: { due: 0, later: 0, canWait: 0, newLeft: 0, newDone: 0 },
        newLater: later.length,
        more: after.length,
        moreByKind: countCards(after.map((card) => card.schedule)),
        rooms: this.roomsLeft(after),
        decks: this.decks,
        load: [],
        settings: settings({ options: this.options as StudyOptions }),
        rules: this.rules,
        today: 20_522,
        now: Date.now(),
      };
    }
    if (call === 'POST /reviews') {
      const answers = body.reviews as StudyAnswer[];
      if (answers.some(this.refuses)) throw Object.assign(new Error('bad answer'), { status: 400 });
      return { results: answers.map((answer) => this.save(answer, reader)) };
    }
    if (call === 'POST /undo') {
      this.accounts[reader] = (this.accounts[reader] ?? []).filter((answer) => answer.clientId !== body.clientId);
      return { undone: null };
    }
    if (call === 'POST /finish' || call === 'GET ') return this.home(reader);
    if (call === 'GET /stats/calendar') return { day: 20_522, since: null, streak: 0, days: [], coming: [] };
    if (call === 'POST /scenes') return { scenes: this.scenes, ...(this.sceneParts ? { parts: this.sceneParts } : {}) };
    if (call === 'POST /cards/actions') {
      const { action, keys, undoneBy } = body as { action: string; keys: string[]; undoneBy?: string };
      for (const key of keys) {
        if (['suspend', 'remove', 'known', 'ignore', 'later'].includes(action)) this.putAway(key);
        else if (action !== 'restart') this.bringBack(key);
      }
      return { cards: keys.length, undo: action === 'restart' ? [undoneBy] : [] };
    }
    if (call.startsWith('GET /note-types/')) {
      const type = this.noteTypes[Number(call.split('/').at(-1))];
      if (!type) throw Object.assign(new Error('gone'), { status: 404 });
      return type;
    }
    return {};
  }

  /** All that the start page shows. */
  home(reader: number) {
    const answers = (this.accounts[reader]?.length ?? 0) + this.answeredInAnki();
    const newLeft = this.waiting.length - this.queue.length;
    return {
      settings: settings({ options: this.options as StudyOptions }),
      summary: summary({
        today: { answers, words: answers, seconds: 60 },
        counts: { due: this.queue.length, learning: 0, later: 0, canWait: 0, newLeft, newDone: 0 },
        ahead: this.tomorrow.length,
        decks: this.theirs,
      }),
      calendar: null,
      anki: this.ankiDecks(),
    };
  }

  private putAway(key: string) {
    const card = this.queue.find((one) => one.key === key);
    if (!card) return;
    const spare = card.schedule.state === 'new' ? this.spares.shift() : undefined;
    this.queue = [...this.queue.filter((one) => one !== card), ...(spare ? [spare] : [])];
    this.away.set(key, { card, spare });
  }

  private bringBack(key: string) {
    const back = this.away.get(key);
    if (!back) return;
    this.away.delete(key);
    this.queue = [back.card, ...this.queue.filter((one) => one !== back.spare)];
    if (back.spare) this.spares.unshift(back.spare);
  }

  private save(answer: StudyAnswer, reader: number) {
    const { clientId, key } = answer;
    const saved = (this.accounts[reader] ??= []);
    if (saved.some((one) => one.clientId === clientId)) return { clientId, key, status: 'duplicate', schedule: null };
    saved.push(answer);
    const card = this.waiting.find((item) => item.key === key);
    const before = this.schedules.get(key) ?? card?.schedule;
    const schedule = before
      ? applyReview(before, answer.rating, answer.reviewedAt, { rules: this.rules, seed: key })
      : null;
    if (schedule) this.schedules.set(key, schedule);
    this.queue = this.queue.filter((item) => item !== card);
    this.tomorrow = this.tomorrow.filter((item) => item.key !== key);
    this.held.cards = this.held.cards.filter((item) => item !== card);
    return { clientId, key, status: 'saved', schedule };
  }
}
