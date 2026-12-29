import type { DataSource } from 'typeorm';
import {
  type AnkiDeckBlock,
  type AnkiDeckCards,
  type AnkiDeckMissing,
  type AnkiDeckPlan,
  type AnkiDeckProblems,
  type AnkiDeckSnapshot,
  MAX_DECK_CARDS,
} from '@brigadasos/nadeshiko-shared/ankiDeck';
import { InvalidRequestError } from '@app/errors';
import { changeStudy, type Db } from '@app/services/study/db';
import { loadStudySettings } from '@app/services/study/settings';
import { LINKED } from '../links';
import type { StoredSchedule } from './cards';
import { packCard, sampleOf } from './content';
import { type Deck, type DeckSetup, deckBeingSent } from './deck';
import { planFiles } from './files';
import type { DeckDay } from './queue';
import { dayLimits, dayStarts, needsOf, type PresetRules, presetRules, scheduleOf, zoneOf } from './raw';

/** Receiving a deck from Anki: what is missing here, the cards, and at the end the snapshot, which is what counts. */

export type Snapshot = Exclude<AnkiDeckSnapshot, { blocked: AnkiDeckBlock }>;

/** Room for the cards of one deck and their styles, already packed. */
const MAX_DECK_TEXT_BYTES = 200_000_000;
/** Cards packed at the same time. */
const AT_ONCE = 4;
/** Answers from which a button that was never used says something. */
const ENOUGH_ANSWERS = 100;

export async function planDeck(db: Db, userId: number, plan: AnkiDeckPlan): Promise<AnkiDeckMissing> {
  const { id } = await deckBeingSent(db, userId, plan.deck);
  // Those of a delivery that was cut and will not go on.
  await db.query(
    `DELETE FROM "AnkiCard" c WHERE deck_id = $1 AND schedule IS NULL
        AND NOT EXISTS (SELECT 1 FROM unnest($2::bigint[]) k WHERE k = c.card_id)`,
    [id, plan.cards.map(([card]) => card)],
  );
  const cards: Array<{ card_id: string; hash: string }> = await db.query(
    `SELECT card_id, hash FROM "AnkiCard" WHERE deck_id = $1`,
    [id],
  );
  const styles: Array<{ hash: string }> = await db.query(`SELECT hash FROM "AnkiStyle" WHERE deck_id = $1`, [id]);
  const { missing, left } = await planFiles(db, id, plan.files);
  await db.query(`UPDATE "AnkiDeck" SET problems = COALESCE(problems, '{}') - 'files' || $2::jsonb WHERE id = $1`, [
    id,
    JSON.stringify(left > 0 ? { files: left } : {}),
  ]);
  const hashes = new Map(cards.map(({ card_id, hash }) => [Number(card_id), hash]));
  const known = new Set(styles.map(({ hash }) => hash));
  return {
    cards: plan.cards.filter(([card, hash]) => hashes.get(card) !== hash).map(([card]) => card),
    styles: plan.styles.filter((hash) => !known.has(hash)),
    files: missing,
  };
}

interface StyleRow {
  hash: string;
  css: string;
  sample: Buffer;
}

/** Keeps cards as Anki drew them. The ones that were here already go on with their dates, now with the new look. */
export async function saveCards(dataSource: DataSource, userId: number, sent: AnkiDeckCards): Promise<void> {
  const { id } = await deckBeingSent(dataSource, userId, sent.deck);
  const [room]: Array<{ cards: number; bytes: number }> = await dataSource.query(
    `SELECT count(*)::int AS cards,
            (COALESCE(sum(octet_length(content)), 0)
             + (SELECT COALESCE(sum(octet_length(css) + octet_length(sample)), 0) FROM "AnkiStyle" WHERE deck_id = $1)
            )::float8 AS bytes
       FROM "AnkiCard" WHERE deck_id = $1`,
    [id],
  );
  // Those of the last snapshot, and those of the one on its way.
  if (!room || room.cards + sent.cards.length > 2 * MAX_DECK_CARDS || room.bytes > MAX_DECK_TEXT_BYTES) {
    await block(dataSource, id, 'big');
    throw new InvalidRequestError('This deck is too large');
  }

  // A card is read with the very sample that it was packed with, and the snapshot of another computer of the reader
  // deletes the styles that no card has yet: one thing at a time.
  await changeStudy(dataSource, userId, async (db) => {
    await deckBeingSent(db, userId, id);
    // Nor can the nightly cleaning empty the deck meanwhile.
    await db.query(`SELECT 1 FROM "AnkiDeck" WHERE id = $1 FOR NO KEY UPDATE`, [id]);
    for (const { hash, css } of sent.styles) {
      const first = sent.cards.find((card) => card.style === hash);
      if (!first) throw new InvalidRequestError('A style comes with the first cards that have it');
      await db.query(
        `INSERT INTO "AnkiStyle" (deck_id, hash, css, sample) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
        [id, hash, css, sampleOf(first)],
      );
    }
    const rows: StyleRow[] = await db.query(
      `SELECT hash, css, sample FROM "AnkiStyle" WHERE deck_id = $1 AND hash = ANY($2::text[])`,
      [id, [...new Set(sent.cards.map(({ style }) => style))]],
    );
    const styles = new Map(rows.map((row) => [row.hash, row]));

    const packed: Array<{ content: Buffer; needs: string }> = [];
    for (let from = 0; from < sent.cards.length; from += AT_ONCE) {
      const some = sent.cards.slice(from, from + AT_ONCE).map(async (card) => {
        const style = styles.get(card.style);
        if (!style) throw new InvalidRequestError('A card came without its style');
        return { content: await packCard(card, style.sample), needs: needsOf(card, style.css).join() };
      });
      packed.push(...(await Promise.all(some)));
    }
    await db.query(
      `INSERT INTO "AnkiCard" (deck_id, card_id, note_id, hash, style, needs, content)
       SELECT $1::int, c.card_id, c.note_id, c.hash, c.style, string_to_array(c.needs, ','), c.content
         FROM unnest($2::bigint[], $3::bigint[], $4::text[], $5::text[], $6::text[], $7::bytea[])
              AS c(card_id, note_id, hash, style, needs, content)
       ON CONFLICT (deck_id, card_id) DO UPDATE SET note_id = EXCLUDED.note_id, hash = EXCLUDED.hash,
              style = EXCLUDED.style, needs = EXCLUDED.needs, content = EXCLUDED.content`,
      [
        id,
        sent.cards.map((card) => card.id),
        sent.cards.map((card) => card.note),
        sent.cards.map((card) => card.hash),
        sent.cards.map((card) => card.style),
        packed.map(({ needs }) => needs),
        packed.map(({ content }) => content),
      ],
    );
  });
}

/** The presets of these decks, each one once, and which of them each deck has. */
function presetsOf(
  decks: Snapshot['decks'],
  balances: boolean,
): { presets: PresetRules[]; ofDeck: Map<number, number> } {
  const texts: string[] = [];
  const presets: PresetRules[] = [];
  const ofDeck = new Map<number, number>();
  for (const { id, preset, retention } of decks) {
    const rules = presetRules(preset, retention ?? null, balances);
    const text = JSON.stringify(rules);
    if (!texts.includes(text)) {
      texts.push(text);
      presets.push(rules);
    }
    ofDeck.set(id, texts.indexOf(text));
  }
  return { presets, ofDeck };
}

/** From here on, the deck is as this says: its cards, their dates and what comes on each day. */
export async function applySnapshot(
  dataSource: DataSource,
  userId: number,
  linkId: string,
  snapshot: Snapshot,
): Promise<void> {
  const { utcOffset, dayStartHour, newCardsIgnoreReviewLimit = false, ratings = [0, 0, 0, 0] } = snapshot;
  const balances = snapshot.loadBalancerEnabled ?? true;
  const own = snapshot.decks.filter(({ id }) => id === snapshot.ankiId);
  const { presets, ofDeck } = presetsOf([...own, ...snapshot.decks], balances);
  const [again, hard, good, easy] = ratings;
  const isPlain = hard + easy === 0 && again + good >= ENOUGH_ANSWERS;
  const limits = dayLimits(own[0]?.preset, own[0] ?? {}, newCardsIgnoreReviewLimit);
  const setup: DeckSetup = { utcOffset, dayStartHour, buttons: isPlain ? 2 : 4, limits, presets, balances };

  const { timeZone } = await loadStudySettings(dataSource, userId);
  const {
    today,
    days: [first],
  } = snapshot;
  const zone = zoneOf(timeZone, utcOffset, Date.now());
  const dayAt = dayStarts({ today, ends: first?.ends ?? Date.now() }, zone, dayStartHour);
  const listed = new Set(snapshot.days.flatMap(({ cards }) => cards));
  const schedules = new Map<number, string>();
  const fresh = new Set<number>();
  for (const row of snapshot.cards) {
    const [card, deck] = row;
    const rules = ofDeck.get(deck);
    const preset = presets[rules ?? -1];
    if (!listed.has(card)) continue;
    if (rules === undefined || !preset) throw new InvalidRequestError('A card came without the preset of its deck');
    const schedule: StoredSchedule = { rules, ...scheduleOf(row, preset, dayAt) };
    if (schedule.state === 'new') fresh.add(card);
    schedules.set(card, JSON.stringify(schedule));
  }
  if (schedules.size < listed.size) throw new InvalidRequestError('A card of the lists came without its dates');
  const days: DeckDay[] = snapshot.days.map(({ ends, cards }) => ({
    ends,
    cards,
    // The lists after the first one with it have it as a review.
    fresh: cards.filter((card) => fresh.delete(card)).length,
  }));

  await changeStudy(dataSource, userId, async (db) => {
    const deck = await deckBeingSent(db, userId, snapshot.deck);
    const cards = [...schedules.keys()];
    const [lost]: Array<{ cards: number }> = await db.query(
      `WITH sent AS (
         SELECT * FROM unnest($2::bigint[], $3::jsonb[]) AS s(card_id, schedule)
       ), moved AS (
         UPDATE "AnkiCard" c SET schedule = sent.schedule FROM sent
          WHERE c.deck_id = $1 AND c.card_id = sent.card_id AND c.schedule IS DISTINCT FROM sent.schedule
       ) SELECT count(*)::int AS cards FROM sent
          WHERE NOT EXISTS (SELECT 1 FROM "AnkiCard" c WHERE c.deck_id = $1 AND c.card_id = sent.card_id)`,
      [deck.id, cards, [...schedules.values()]],
    );
    if (lost?.cards !== 0) throw new InvalidRequestError('Some of these cards have not arrived');
    await db.query(
      `DELETE FROM "AnkiCard" c WHERE deck_id = $1
          AND NOT EXISTS (SELECT 1 FROM unnest($2::bigint[]) k WHERE k = c.card_id)`,
      [deck.id, cards],
    );
    await db.query(
      `DELETE FROM "AnkiStyle" s WHERE deck_id = $1
          AND NOT EXISTS (SELECT 1 FROM "AnkiCard" c WHERE c.deck_id = s.deck_id AND c.style = s.hash)`,
      [deck.id],
    );
    const needs: Array<{ need: string; cards: number }> = await db.query(
      `SELECT need, count(*)::int AS cards FROM "AnkiCard", unnest(needs) AS need WHERE deck_id = $1 GROUP BY need`,
      [deck.id],
    );
    // The answers to a card go with it when it changes decks. The one it was in may still say that it has it.
    await db.query(
      `UPDATE "AnkiReview" r SET deck_id = $1 FROM "AnkiDeck" before
        WHERE before.id = r.deck_id AND before.user_id = $2 AND r.deck_id <> $1 AND r.card_id = ANY($3::bigint[])
          AND NOT EXISTS (SELECT 1 FROM "AnkiCard" c WHERE c.deck_id = r.deck_id AND c.card_id = r.card_id)`,
      [deck.id, userId, cards],
    );
    const problems: AnkiDeckProblems = {
      ...(needs.length > 0 && { cards: Object.fromEntries(needs.map(({ need, cards }) => [need, cards])) }),
      ...(deck.problems.files && { files: deck.problems.files }),
    };
    await db.query(
      `UPDATE "AnkiDeck" SET name = $2, anki_id = $3, link_id = $4, rules = $5::jsonb, days = $6::jsonb,
              problems = $7::jsonb, sent_at = clock_timestamp(),
              status = CASE status WHEN 'paused' THEN status ELSE 'ready' END
        WHERE id = $1`,
      [
        deck.id,
        snapshot.name,
        snapshot.ankiId,
        linkId,
        JSON.stringify(setup),
        JSON.stringify(days),
        JSON.stringify(problems),
      ],
    );
  });
}

/** An Anki says why its deck can't be reviewed here. */
export async function blockDeck(
  db: Db,
  userId: number,
  linkId: string,
  id: number,
  reason: AnkiDeckBlock,
): Promise<void> {
  const deck = await deckBeingSent(db, userId, id);
  if (reason === 'missing' && (await isElsewhere(db, userId, linkId, deck))) return;
  await block(db, deck.id, reason);
}

async function block(db: Db, id: number, reason: AnkiDeckBlock): Promise<void> {
  await db.query(
    `UPDATE "AnkiDeck" SET problems = COALESCE(problems, '{}') || $2::jsonb,
            status = CASE status WHEN 'paused' THEN status ELSE 'blocked' END
      WHERE id = $1`,
    [id, JSON.stringify({ blocked: reason })],
  );
}

/** Whether the deck is of another of the reader's Ankis. */
async function isElsewhere(db: Db, userId: number, linkId: string, deck: Deck): Promise<boolean> {
  if (deck.linkId) return deck.linkId !== linkId;
  const [other]: unknown[] = await db.query(
    `SELECT 1 FROM ${LINKED} WHERE l.user_id = $1 AND l.id <> $2 AND l.collection->'decks' ? $3 LIMIT 1`,
    [userId, linkId, deck.name],
  );
  return other !== undefined;
}
