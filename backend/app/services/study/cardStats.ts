import type { DataSource } from 'typeorm';
import { elapsedBetween, KNOWN_INTERVAL_DAYS, recallOf } from '@brigadasos/nadeshiko-shared/study';
import { ankiDeckNumber } from '@brigadasos/nadeshiko-shared/ankiDeck';
import {
  CARD_COUNTS,
  type CardCount,
  type CardStanding,
  type CardStats,
  type Spread,
} from '@brigadasos/nadeshiko-shared/studyApi';
import { deckRules, loadDecks } from '@app/services/anki/deck/deck';
import { VOCAB_STATE } from '@app/services/vocabulary/types';
import { wordsSaid } from './actions';
import { cardsWhere } from './browse';
import { CARD_COLUMNS, comesUp, scheduleOfRow, type StudyCardRow } from './cards';
import { loadByDeck, type OnlyDeck } from './decks';
import { inTurn } from './listening';
import { dayOf, type StudySettings, todayOf } from './settings';
import { listedCards } from './theirAnki';
import { daysOf } from './waiting';

/** What the reader's cards are like now, with the words of the decks of their Anki: where they stand, how far apart their
 * reviews are, how well they are remembered and when they come back. */

/** How many cards there are at each number of days. */
class Days {
  private readonly cards = new Map<number, number>();

  add(days: number, cards = 1): void {
    this.cards.set(days, (this.cards.get(days) ?? 0) + cards);
  }

  spread(): Spread {
    return [...this.cards].sort(([a], [b]) => a - b);
  }
}

const percents = () => new Array<number>(100).fill(0);
/** One more at this share, from 0 to 1. */
function addAt(all: number[], share: number): void {
  const percent = Math.min(99, Math.max(0, Math.floor(share * 100)));
  all[percent] = (all[percent] ?? 0) + 1;
}

/** With a card as `c`, on the study day from `$2` to `$3`, before `$4`: its day has come and it waits for another one, as
 * the buried cards of Anki do. The reader put it off, or the other card of its word is of today. */
const PUT_OFF = `(CASE WHEN c.due_at < $3::timestamptz THEN NOT ${inTurn('$2')} WHEN c.state = 0 THEN TRUE
  ELSE c.state = 2 AND c.due_at < $4::timestamptz AND c.last_review_at + c.interval_days * interval '24 hours' < $3::timestamptz END)`;

/** The cards that have a date, and how many of them come back at each moment. */
async function dated(
  db: DataSource,
  userId: number,
  settings: StudySettings,
  only: OnlyDeck | null,
): Promise<Pick<CardStats, 'due' | 'load'>> {
  const [today, tomorrow] = daysOf(settings);
  type Row = { due_at: Date; waits: boolean; cards: number; load: number };
  const rows: Row[] = await db.query(
    `SELECT due_at, due_at < $3::timestamptz AND NOT ${inTurn('$2')} AS waits, count(*)::int AS cards,
            sum(1.0 / greatest(1, interval_days))::float8 AS load
       FROM "StudyCard" c
      WHERE user_id = $1 AND state <> 0 AND ${comesUp(settings)} AND ${only ? `deck_id = ${only.id}` : 'TRUE'}
      GROUP BY 1, 2
     UNION ALL
     SELECT due_at, due_at < $3::timestamptz AND COALESCE(buried_until > now(), FALSE), count(*)::int,
            sum(1.0 / greatest(1, interval_days))::float8
       FROM "AnkiDeck" d JOIN "AnkiEntry" e ON e.deck_id = d.id
      WHERE d.user_id = $1 AND d.status = 'ready' AND state <> 0 AND NOT suspended AND ${only ? `d.id = ${only.anki}` : 'TRUE'}
      GROUP BY 1, 2`,
    [userId, today, tomorrow],
  );
  const now = todayOf(settings);
  const due = new Days();
  for (const { due_at, waits, cards } of rows) due.add(waits ? 1 : dayOf(settings, due_at.getTime()) - now, cards);
  return { due: due.spread(), load: Math.round(rows.reduce((sum, row) => sum + row.load, 0)) };
}

export async function cardStats(
  db: DataSource,
  userId: number,
  settings: StudySettings,
  only: OnlyDeck | null = null,
): Promise<CardStats> {
  const [said, { rulesOf }, inAnki] = await Promise.all([
    wordsSaid(db, userId, VOCAB_STATE.KNOWN),
    loadByDeck(db, userId, settings),
    loadDecks(db, userId),
  ]);
  const rulesInAnki = new Map(inAnki.map((deck) => [ankiDeckNumber(deck.id), deckRules(deck, settings.timeZone)[0]]));
  const those = `c.removed_at IS NULL AND ${only ? `c.deck_id = ${only.id}` : 'TRUE'}`;
  type Row = StudyCardRow & { standing: CardStanding; created_at: Date };
  type Which = { id: string; source: number };
  const [cards, putOff, coming]: [Row[], Which[], Pick<CardStats, 'due' | 'load'>] = await Promise.all([
    db.query(
      `SELECT ${CARD_COLUMNS}, c.created_at, c.standing FROM ${cardsWhere(settings, listedCards(CARD_COLUMNS), those)}`,
      [userId, said],
    ),
    db.query(
      `SELECT c.id, 0 AS source FROM "StudyCard" c WHERE c.user_id = $1 AND ${comesUp(settings)} AND ${those} AND ${PUT_OFF}
       UNION ALL
       SELECT e.card_id, -e.deck_id FROM "AnkiDeck" d JOIN "AnkiEntry" e ON e.deck_id = d.id
        WHERE d.user_id = $1 AND e.buried_until > now()`,
      [userId, ...daysOf(settings)],
    ),
    dated(db, userId, settings, only),
  ]);

  // A card of their Anki has the number that it has there.
  const nameOf = (id: string, source: number | null) => `${Math.min(0, source ?? 0)}:${id}`;
  const buried = new Set(putOff.map(({ id, source }) => nameOf(id, source)));
  const counts = Object.fromEntries(CARD_COUNTS.map((name) => [name, 0])) as Record<CardCount, number>;
  const [today, now] = [todayOf(settings), Date.now()];
  const [added, intervals, stability] = [new Days(), new Days(), new Days()];
  const [difficulty, recall] = [percents(), percents()];
  for (const card of cards) {
    const { standing, state } = card;
    const learning = state === 3 ? 'relearning' : 'learning';
    if (buried.has(nameOf(card.id, card.source_id))) counts.buried += 1;
    else if (standing === 'learning') counts[learning] += 1;
    else counts[standing === 'known' ? 'mature' : (standing as CardCount)] += 1;
    added.add(Math.max(0, today - dayOf(settings, card.created_at.getTime())));
    if (state < 2) continue;
    if (card.interval_days > 0) intervals.add(card.interval_days);
    if (card.stability === null || card.last_review_at === null) continue;
    stability.add(Math.max(1, Math.round(card.stability)));
    if (card.difficulty !== null) addAt(difficulty, (card.difficulty - 1) / 9);
    const rules = rulesInAnki.get(card.source_id ?? 0) ?? rulesOf(card.deck_id);
    const remembered = recallOf(scheduleOfRow(card), elapsedBetween(card.last_review_at.getTime(), now, rules), rules);
    if (remembered !== null) addAt(recall, remembered);
  }
  return {
    day: today,
    counts,
    ...coming,
    added: added.spread(),
    intervals: intervals.spread(),
    stability: stability.spread(),
    difficulty,
    recall,
  };
}
