import { LEARN_AHEAD_MS, REVIEW_BATCH_SIZE } from '@brigadasos/nadeshiko-shared/study';
import { apiErrorStatus } from '~/utils/apiError';
import { reportError } from '~/utils/reportError';
import {
  isAct,
  OPPOSITE_ACTION,
  putsAway,
  studyApi,
  type SavedAnswer,
  type StudyAct,
  type StudyAnswer,
  type StudyCard,
} from '~/utils/study';
import { changesDone, studyChanged } from '~/utils/studyChanges';
import { answersOf, offlineReader, SAVED } from '~/utils/studyDevice';

/** The order cards are shown in and the answers still to be sent: everything of a session that needs no page. */

/** The next card: one whose minutes are up, then the queue, and with nothing else, one up to `early` before its time. */
export function pickNext<Card extends Pick<StudyCard, 'schedule'>>(
  ready: readonly Card[],
  waiting: readonly Card[],
  now: number,
  moreToCome: boolean,
  early = LEARN_AHEAD_MS,
): Card | null {
  const soonest = [...waiting].sort((a, b) => a.schedule.dueAt - b.schedule.dueAt)[0];
  if (soonest && soonest.schedule.dueAt <= now) return soonest;
  if (ready[0]) return ready[0];
  if (moreToCome || !soonest) return null;
  return soonest.schedule.dueAt <= now + early ? soonest : null;
}

/** The cards of several places in one line: those of each in its order, and spread over the whole day. `dealt` have come
 * already, and `upcoming` come after the ones in hand. */
export const spread = <Card>(
  places: ReadonlyArray<{ hand: readonly Card[]; dealt: number; upcoming: number }>,
): Card[] =>
  places
    .flatMap(({ hand, dealt, upcoming }) =>
      hand.map((card, index) => ({ card, at: (dealt + index + 0.5) / (dealt + hand.length + upcoming) })),
    )
    .sort((a, b) => a.at - b.at)
    .map(({ card }) => card);

/** What an answer waits here with, whatever it answers. */
export type OutboxAnswer = Pick<StudyAnswer, 'clientId' | 'key' | 'reviewedAt'>;

/** Who takes the answers to one kind of card. */
interface AnswerApi<Answer> {
  reviews(answers: Answer[], reader: number): Promise<{ results: SavedAnswer[] }>;
  undo(clientId: string, reader: number): Promise<unknown>;
}

interface KeptAnswer<Answer> {
  review: Answer;
  /** It has been in a request: the server may have it, even if no reply came. */
  tried?: true;
}

const UNDO = 'undo:';

function deviceStorage(): Storage | null {
  try {
    return import.meta.client ? window.localStorage : null;
  } catch {
    return null;
  }
}

/**
 * The answers of one reader that this device has not managed to send yet. Each has an entry of its own in the browser's
 * storage, written at once: a closed tab loses none, and two tabs never write over each other's.
 */
export class Outbox<Answer extends OutboxAnswer> {
  /** What the browser refused to store (a private window, a full disk) lasts as long as the page. */
  private readonly memory = new Map<string, string>();

  constructor(
    readonly reader: number,
    readonly prefix: string,
    readonly api: AnswerApi<Answer>,
    private readonly storage: Storage | null = deviceStorage(),
    private readonly keepsCards = () => false,
  ) {}

  private put(id: string, value: unknown): void {
    const text = JSON.stringify(value);
    try {
      if (!this.storage) throw new Error('No storage');
      this.storage.setItem(this.prefix + id, text);
      this.memory.delete(id);
    } catch {
      this.memory.set(id, text);
    }
  }

  private drop(id: string): void {
    this.memory.delete(id);
    this.storage?.removeItem(this.prefix + id);
  }

  /** Everything that waits, oldest answer first, and the `saved` ones. An entry that cannot be read counts as none. */
  protected read(): { answers: KeptAnswer<Answer>[]; saved: Answer[]; undone: Set<string> } {
    const entries = new Map<string, string>();
    for (let i = 0; i < (this.storage?.length ?? 0); i++) {
      const key = this.storage?.key(i);
      if (key?.startsWith(this.prefix)) entries.set(key.slice(this.prefix.length), this.storage?.getItem(key) ?? '');
    }
    for (const [id, text] of this.memory) entries.set(id, text);

    const answers: KeptAnswer<Answer>[] = [];
    const saved: Answer[] = [];
    const undone = new Set<string>();
    for (const [id, text] of entries) {
      if (id.startsWith(UNDO)) undone.add(id.slice(UNDO.length));
      else {
        try {
          const kept = JSON.parse(text) as KeptAnswer<Answer> | null;
          if (kept?.review?.clientId === id) answers.push(kept);
          else if (kept && id === SAVED + kept.review?.clientId) saved.push(kept.review);
        } catch {}
      }
    }
    answers.sort((a, b) => a.review.reviewedAt - b.review.reviewedAt);
    return { answers, saved, undone };
  }

  /** Whether the server takes these two in one request. */
  protected goTogether(_one: Answer, _next: Answer): boolean {
    return true;
  }

  add(review: Answer): void {
    this.put(review.clientId, { review });
    studyChanged();
  }

  /** Takes an answer back. One that never left is forgotten here; the undo of any other is sent after it. */
  undo(clientId: string): void {
    const kept = this.read().answers.find(({ review }) => review.clientId === clientId);
    if (kept && !kept.tried) this.drop(clientId);
    else this.put(UNDO + clientId, true);
    studyChanged();
  }

  /**
   * What to send next: an answer to take back, or a batch of answers, which from now on the server may have. An answer
   * taken back closes its batch: the ones after it count from where the undo leaves the card.
   */
  next(limit: number): Answer[] | string | null {
    const { answers, undone } = this.read();
    const here = new Set(answers.map(({ review }) => review.clientId));
    const undo = [...undone].find((clientId) => !here.has(clientId));
    if (undo) return undo;
    const last = answers.findIndex(({ review }, at) => {
      const next = answers[at + 1];
      return at + 1 === limit || undone.has(review.clientId) || !next || !this.goTogether(review, next.review);
    });
    const batch = answers.slice(0, last + 1);
    for (const { review, tried } of batch) if (!tried) this.put(review.clientId, { review, tried: true });
    return batch.length > 0 ? batch.map(({ review }) => review) : null;
  }

  /** Forgets what is settled: the server has it, or will never take it. */
  sent(what: Answer[] | string): void {
    if (typeof what === 'string') {
      this.drop(UNDO + what);
      this.drop(SAVED + what);
      return;
    }
    for (const review of what) {
      this.drop(review.clientId);
      // The cards kept here do not know of it yet.
      if (this.keepsCards()) this.put(SAVED + review.clientId, { review });
    }
  }

  /** The answers given here that the cards kept here may not know of, sent or not, without the ones taken back. */
  given(): Answer[] {
    const { answers, saved, undone } = this.read();
    return [...saved, ...answers.map(({ review }) => review)].filter(({ clientId }) => !undone.has(clientId));
  }

  /** Newer cards know of these. */
  settle(clientIds: readonly string[]): void {
    for (const clientId of clientIds) this.drop(SAVED + clientId);
  }

  /** Answers the server does not have the way the reader left them. */
  get size(): number {
    const { answers, undone } = this.read();
    return new Set([...undone, ...answers.map(({ review }) => review.clientId)]).size;
  }

  /** Cards with an answer the server does not have yet, so it does not hand them out again. */
  keys(): string[] {
    return this.read().answers.map(({ review }) => review.key);
  }

  /** The same for the ones that were put away, which take no place of the day. */
  away(): string[] {
    return [];
  }
}

/** The ones that say when they were done, each with its own time and id. */
const isDated = ({ action }: StudyAct) => action === 'later' || action === 'restart';

const wordsApi: AnswerApi<StudyAnswer | StudyAct> = {
  undo: (clientId, reader) => studyApi.undo(clientId, reader),
  async reviews(batch, reader) {
    const [first] = batch;
    if (!first || !isAct(first)) return studyApi.reviews(batch as StudyAnswer[], reader);
    const { action, clientId, reviewedAt, deck, source } = first;
    const dated = isDated(first) ? { at: reviewedAt, undoneBy: clientId } : {};
    await studyApi.act(
      action,
      batch.map(({ key }) => key),
      reader,
      { deck, source, ...dated },
    );
    return { results: [] };
  },
};

/** The answers to the words of the study area and, among them, what the reader did to a card in place of answering it. */
export class StudyOutbox extends Outbox<StudyAnswer | StudyAct> {
  /** What was done here, which is undone by doing the opposite. */
  private readonly acts = new Map<string, StudyAct>();

  constructor(reader: number, storage = deviceStorage(), keepsCards = () => offlineReader() === reader) {
    super(reader, answersOf(reader), wordsApi, storage, keepsCards);
  }

  /** The same done to several cards is one request. */
  protected override goTogether(one: StudyAnswer | StudyAct, next: StudyAnswer | StudyAct): boolean {
    if (!isAct(one) || !isAct(next)) return !isAct(one) && !isAct(next);
    return !isDated(one) && one.action === next.action && one.deck === next.deck && one.source === next.source;
  }

  override add(review: StudyAnswer | StudyAct): void {
    if (!isAct(review)) return void super.add(review);
    // It is about the card as everything that waits leaves it, whatever the clock says.
    const last = this.read().answers.at(-1)?.review.reviewedAt ?? 0;
    const act = { ...review, reviewedAt: Math.max(review.reviewedAt, last + 1) };
    this.acts.set(act.clientId, act);
    super.add(act);
  }

  override undo(clientId: string): void {
    const act = this.acts.get(clientId);
    const action = act && OPPOSITE_ACTION[act.action];
    const neverLeft = this.read().answers.some(({ review, tried }) => review.clientId === clientId && !tried);
    if (!action || neverLeft) return void super.undo(clientId);
    const { key, reviewedAt } = act;
    this.add({ clientId: crypto.randomUUID(), key, reviewedAt, action });
  }

  override keys(): string[] {
    return this.waiting().flatMap((one) => (isAct(one) ? [] : one.key));
  }

  /** By the last thing done to each. */
  override away(): string[] {
    const last = new Map(this.waiting().flatMap((one) => (isAct(one) ? [[one.key, one.action] as const] : [])));
    return [...last].flatMap(([key, action]) => (putsAway(action) ? key : []));
  }

  private waiting(): Array<StudyAnswer | StudyAct> {
    return this.read().answers.map(({ review }) => review);
  }
}

/**
 * Sends what waits on the device, in order, until nothing is left. An answer the server refuses as wrong is dropped;
 * one it missed stays, and the error comes out of here. `onSent` hears of each request that went through.
 */
export async function deliver<Answer extends OutboxAnswer>(
  outbox: Outbox<Answer>,
  onSent?: (results: SavedAnswer[]) => void,
): Promise<void> {
  const { api, reader } = outbox;
  async function send(what: Answer[] | string): Promise<void> {
    let results: SavedAnswer[] = [];
    try {
      if (typeof what === 'string') await api.undo(what, reader);
      else ({ results } = await api.reviews(what, reader));
    } catch (error) {
      // Only what is wrong in itself: a 404, say, is a server in the middle of an update.
      if (![400, 422].includes(apiErrorStatus(error) ?? 0)) throw error;
      if (typeof what === 'string') reportError('study:undo-refused', error);
      else reportError('study:answers-refused', error, { answers: String(what.length) });
      // One wrong answer must not hold the others back: each goes alone, and only the wrong one is dropped.
      if (typeof what !== 'string' && what.length > 1) {
        for (const review of what) await send([review]);
        return;
      }
    }
    outbox.sent(what);
    onSent?.(results);
  }
  for (let next = outbox.next(REVIEW_BATCH_SIZE); next; next = outbox.next(REVIEW_BATCH_SIZE)) await send(next);
}

/** What this page is sending, by the place where it waits. */
const turns = new Map<string, Promise<unknown>>();

/**
 * `deliver` for the parts of a page, one after another. Two at once would send the same answers, and what is read when the
 * first of them is done would be older than the last ones to arrive.
 */
export async function deliverInTurn<Answer extends OutboxAnswer>(
  outbox: Outbox<Answer>,
  onSent?: (results: SavedAnswer[]) => void,
): Promise<void> {
  const { prefix } = outbox;
  while (turns.has(prefix)) await turns.get(prefix);
  const turn = deliver(outbox, onSent).finally(() => turns.delete(prefix));
  turns.set(
    prefix,
    turn.catch(() => {}),
  );
  await turn;
}

const going = new Map<number, Promise<StudyOutbox>>();

/**
 * What is asked for after this has everything that was done here: what this page was sending, and the answers that a
 * session that was just left, or a closed tab, still had to send. Gives the ones that could not go. The parts of a page
 * ask at once, and they go only once.
 */
export function sendWhatWaits(reader: number): Promise<StudyOutbox> {
  async function send() {
    const outbox = new StudyOutbox(reader);
    await changesDone();
    // A session sends the answers to the cards of their Anki too.
    await Promise.allSettled([deliverInTurn(outbox), ...turns.values()]);
    going.delete(reader);
    return outbox;
  }
  const sending = going.get(reader) ?? send();
  going.set(reader, sending);
  return sending;
}
