import { LEARN_AHEAD_MS, REVIEW_BATCH_SIZE } from '@brigadasos/nadeshiko-shared/study';
import { apiErrorStatus } from '~/utils/apiError';
import { reportError } from '~/utils/reportError';
import { studyApi, type SavedAnswer, type StudyAnswer, type StudyCard } from '~/utils/study';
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
    private readonly prefix: string,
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
  private read(): { answers: KeptAnswer<Answer>[]; saved: Answer[]; undone: Set<string> } {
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

  add(review: Answer): void {
    this.put(review.clientId, { review });
  }

  /** Takes an answer back. One that never left is forgotten here; the undo of any other is sent after it. */
  undo(clientId: string): void {
    const kept = this.read().answers.find(({ review }) => review.clientId === clientId);
    if (kept && !kept.tried) this.drop(clientId);
    else this.put(UNDO + clientId, true);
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
    const last = answers.findIndex(({ review }) => undone.has(review.clientId));
    const batch = answers.slice(0, last < 0 ? limit : Math.min(limit, last + 1));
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
}

/** The answers to the words of the study area. */
export class StudyOutbox extends Outbox<StudyAnswer> {
  constructor(reader: number, storage = deviceStorage(), keepsCards = () => offlineReader() === reader) {
    super(reader, answersOf(reader), studyApi, storage, keepsCards);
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
