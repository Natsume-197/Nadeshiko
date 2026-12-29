import type { AnkiDeckCard, AnkiDeckSession, AnkiDrawnCards } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { countCards, SESSION_BATCH_SIZE } from '@brigadasos/nadeshiko-shared/study';
import type { Db } from '@app/services/study/db';
import { loadStudySettings } from '@app/services/study/settings';
import { answersSince, cardsNow, type DeckCard } from './cards';
import { unpackCard } from './content';
import { deckRules, loadDecks } from './deck';
import { loadDeckLoads } from './listing';
import { passFor } from './pass';
import { type DeckToday, deckToday, sumOf } from './today';

/** Characters of cards in one answer, which a heavy template would otherwise make slow. There is always one card. */
const MAX_SESSION_CHARS = 4_000_000;

/** A card and the deck it is dealt from. */
interface Dealt {
  deck: number;
  card: DeckCard;
}

/** These cards as Anki draws them, with the styles they use. Each one's `rules` are still the number that its deck gives
 * them. */
async function drawCards(db: Db, dealt: readonly Dealt[]): Promise<Pick<AnkiDeckSession, 'cards' | 'styles'>> {
  const asked = [dealt.map(({ deck }) => deck), dealt.map(({ card }) => card.id)];
  const rows: Array<{ deck_id: number; card_id: string; style: string; content: Buffer }> = await db.query(
    `SELECT deck_id, card_id, style, content FROM "AnkiCard"
      WHERE (deck_id, card_id) IN (SELECT * FROM unnest($1::int[], $2::bigint[]))`,
    asked,
  );
  const styles: Array<{ deck_id: number; hash: string; css: string; sample: Buffer }> = await db.query(
    `SELECT deck_id, hash, css, sample FROM "AnkiStyle"
      WHERE (deck_id, hash) IN (SELECT * FROM unnest($1::int[], $2::text[]))`,
    [rows.map((row) => row.deck_id), rows.map(({ style }) => style)],
  );
  const samples = new Map(styles.map(({ deck_id, hash, sample }) => [`${deck_id}:${hash}`, sample]));
  const packed = new Map(rows.map((row) => [`${row.deck_id}:${row.card_id}`, row]));
  const cards: AnkiDeckCard[] = [];
  let chars = 0;
  for (const { deck, card } of dealt) {
    const row = packed.get(`${deck}:${card.id}`);
    const sample = samples.get(`${deck}:${row?.style}`);
    // A sync may have ended in between.
    if (!row || !sample) continue;
    const content = await unpackCard(row.content, sample);
    chars += content.front.length + content.back.length;
    if (cards.length > 0 && chars > MAX_SESSION_CHARS) break;
    const { id, rules, schedule } = card;
    cards.push({ id, deck, pass: passFor(deck), ...content, style: row.style, rules, schedule });
  }
  const used = new Set(cards.map(({ style }) => style));
  return {
    cards,
    // By what they say: the same one in two decks is one.
    styles: Object.fromEntries(styles.filter(({ hash }) => used.has(hash)).map(({ hash, css }) => [hash, css])),
  };
}

/** One card of a deck, as a session has it. Null for one that is only in Anki: here are the ones of the next days. */
export async function drawCard(db: Db, userId: number, deckId: number, id: number): Promise<AnkiDrawnCards | null> {
  const [deck] = await loadDecks(db, userId, deckId);
  if (!deck) return null;
  const rules = deckRules(deck, (await loadStudySettings(db, userId)).timeZone);
  const card = (await cardsNow(db, deckId, rules, [id], await answersSince(db, deckId, [id]))).get(id);
  const { cards, styles } = await drawCards(db, card ? [{ deck: deckId, card }] : []);
  return cards.length > 0 ? { cards, styles, rules } : null;
}

const inSteps = ({ schedule: { state } }: DeckCard) => state === 'learning' || state === 'relearning';

/** The queues of several decks as one: each goes in its own order and in step with the others, so that none waits for
 * another to end. The cards whose minutes are up go first, and the ones that are some minutes early last. */
function mixed(decks: ReadonlyArray<{ deck: number; today: DeckToday }>, now: number): Dealt[] {
  const places = decks.flatMap(({ deck, today: { order, cards } }) => {
    const queue = order.flatMap((id) => cards.get(id) ?? []);
    const back = queue.findIndex((card) => !inSteps(card));
    const last = queue.findLastIndex((card) => !inSteps(card) || card.schedule.dueAt <= now);
    return queue.map((card, i) => {
      const isBack = back < 0 || i < back;
      return { deck, card, at: i > last ? 2 : isBack ? 0 : (i + 0.5) / queue.length };
    });
  });
  // A card that has just changed decks can be in both.
  const seen = new Set<number>();
  return places.sort((a, b) => a.at - b.at).filter(({ card: { id } }) => !seen.has(id) && seen.add(id));
}

/** The next cards of the reader's decks, or `only` of one, complete. `have` are the ones that the page still holds without
 * an answer. */
export async function nextDeckCards(
  db: Db,
  userId: number,
  have: readonly number[],
  only: number | null = null,
): Promise<AnkiDeckSession> {
  const now = Date.now();
  const decks = await loadDecks(db, userId, only);
  const { timeZone } = await loadStudySettings(db, userId);
  const [load, ...days] = await Promise.all([
    loadDeckLoads(db, decks, timeZone),
    ...decks.map((deck) => deckToday(db, userId, deck, now)),
  ]);
  const ready = decks.flatMap(({ id }, i) => {
    const today = days[i];
    return today ? [{ deck: id, today }] : [];
  });

  const held = new Set(have);
  const left = mixed(ready, now).filter(({ card }) => !held.has(card.id));
  const { cards, styles } = await drawCards(db, left.slice(0, SESSION_BATCH_SIZE));
  const dealt = new Set(cards.map(({ id }) => id));
  // The rules of all the decks go one after another.
  const from = new Map<number, number>();
  const rules = ready.flatMap(({ deck, today }, i) => {
    from.set(
      deck,
      ready.slice(0, i).reduce((sum, before) => sum + before.today.rules.length, 0),
    );
    return today.rules;
  });
  return {
    ready: ready.length > 0,
    cards: cards.map((card) => ({ ...card, rules: card.rules + (from.get(card.deck) ?? 0) })),
    more: left.length - cards.length,
    moreByKind: countCards(left.flatMap(({ card }) => (dealt.has(card.id) ? [] : card.schedule))),
    done: ready.reduce((sum, { today }) => sum + today.finished, 0),
    counts: sumOf(ready.map(({ today }) => today.counts)),
    rules,
    load,
    styles,
    now,
  };
}
