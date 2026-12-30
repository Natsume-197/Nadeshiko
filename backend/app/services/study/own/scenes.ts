import { parseStudyCardKey } from '@brigadasos/nadeshiko-shared/study';
import { type ImportedFile, type ImportedScene, OWN_FILES } from '@brigadasos/nadeshiko-shared/studyImport';
import type { SlimToken } from '@app/models/Segment';
import { ownPassFor } from '@app/services/anki/deck/pass';
import { hasKanji } from '@app/services/dictionary/import/entries';
import { segmentParser } from '@app/services/parser';
import { SegmentResponse } from '@app/services/search/segmentDocument/SegmentResponse';
import { attributeTokensOnDemand } from '@app/services/search/segmentDocument/wordAttributionLookup';
import { logger } from '@config/log';
import type { SegmentOutput } from 'generated/outputTypes';
import type { Db } from '../db';
import { readAsCard, tokensSaying } from '../scenes';
import { KEY_OF_OWN } from './looks';

/**
 * What imported cards had of their own: the sentence they were made from, with its picture and its sound, and the word
 * said alone. The card shows them in place of a scene of ours, unless the reader wants otherwise.
 */

export interface OwnScene {
  /** Null when it had none. */
  sentence: (Pick<SegmentOutput['textJa'], 'content' | 'tokens'> & { wordTokens: number[] }) | null;
  translation: string | null;
  /** Addresses of its files, on the site and on the card host alike. */
  picture: string | null;
  sound: string | null;
}

export interface OwnRow {
  card_id: string;
  /** False when the reader keeps another scene for the card. */
  shown: boolean;
  /** Of ours, when the card had been made here. */
  segment_id: number | null;
  sentence: string | null;
  marked: [from: number, to: number] | null;
  translation: string | null;
  /** The files that are here, by their place in the store. */
  picture: string | null;
  sound: string | null;
  word_sound: string | null;
}

/** Files of the readers' own cards are in this folder of the store. */
export const OWN_FOLDER = 'own/';

/** What these cards had, by card. Nothing for a reader who prefers our scenes. */
export async function loadOwn(db: Db, userId: number, cardIds: readonly string[]): Promise<Map<string, OwnRow>> {
  if (cardIds.length === 0) return new Map();
  const file = (place: number) => `max(${KEY_OF_OWN}) FILTER (WHERE f.file = ${place})`;
  const rows: OwnRow[] = await db.query(
    `SELECT o.card_id, o.shown, o.segment_id, o.sentence, o.marked, o.translation,
            ${file(0)} AS picture, ${file(1)} AS sound, ${file(2)} AS word_sound
       FROM "StudyOwnScene" o LEFT JOIN "StudyOwnFile" f ON f.card_id = o.card_id
      WHERE o.card_id = ANY($1::bigint[])
        AND NOT EXISTS (SELECT 1 FROM "StudySettings" WHERE user_id = $2 AND options->>'own' = 'false')
      GROUP BY o.card_id`,
    [cardIds, userId],
  );
  return new Map(rows.map((row) => [row.card_id, row]));
}

/** Whether there is something of its scene to show: a sentence alone is less than any scene of ours. */
export const hasOwnScene = ({ picture, sound }: OwnRow): boolean => picture !== null || sound !== null;

export function ownAddress(userId: number, key: string | null | undefined): string | null {
  return key ? `/d/${ownPassFor(userId)}/${key.slice(OWN_FOLDER.length)}` : null;
}

/** The tokens of a sentence that a stretch of it falls on. */
const tokensAt = (tokens: readonly SlimToken[], [from, to]: readonly [number, number]): number[] =>
  tokens.flatMap(({ b, e }, index) => (b < to && e > from ? [index] : []));

/** Each of these as the page shows it, by card. `key` is the one of the card, and `headword` its word. */
export async function describeOwn(
  userId: number,
  cards: ReadonlyArray<{ row: OwnRow; key: string; headword: string }>,
): Promise<Map<string, OwnScene>> {
  const told = cards.filter(({ row }) => row.sentence);
  let parsed: SlimToken[][] = [];
  try {
    if (told.length > 0) parsed = await segmentParser.parse(told.map(({ row }) => row.sentence ?? ''));
  } catch (error) {
    // Its words cannot be told apart, but it can still be read.
    logger.warn({ err: error }, "Could not parse the sentences of a reader's cards");
  }
  const attributed = await attributeTokensOnDemand(parsed.flat());
  const tokensOf = new Map(told.map(({ row }, index) => [row.card_id, parsed[index] ?? []]));
  return new Map(
    cards.map(({ row, key, headword }) => {
      const { sentence, marked, translation } = row;
      const { wordId = 0, reading = '' } = parseStudyCardKey(key) ?? {};
      const tokens = tokensOf.get(row.card_id) ?? [];
      const saying = tokensSaying(tokens, attributed, wordId);
      const place = (): [number, number] | null => {
        // One kana alone is in any sentence.
        const written = [headword, reading].filter((text) => text.length > 1 || hasKanji(text));
        const found = written.find((text) => sentence?.includes(text)) ?? '';
        const from = found ? (sentence ?? '').indexOf(found) : -1;
        return marked ?? (from < 0 ? null : [from, from + found.length]);
      };
      const at = saying.length > 0 ? null : place();
      const wordTokens = at ? tokensAt(tokens, at) : saying;
      // What was found by its place can be a longer word.
      const alone = wordTokens.filter((index) => tokens[index]?.s === headword);
      return [
        row.card_id,
        {
          sentence: sentence
            ? {
                content: sentence,
                tokens: SegmentResponse.normalizeTokens(readAsCard(tokens, alone, reading)),
                wordTokens,
              }
            : null,
          translation,
          picture: ownAddress(userId, row.picture),
          sound: ownAddress(userId, row.sound),
        },
      ];
    }),
  );
}

/** What these cards had, as an import brings it, by card. */
export async function exportOwn(db: Db, cardIds: readonly string[]): Promise<Map<string, ImportedScene>> {
  const rows: Array<
    Pick<OwnRow, 'card_id' | 'sentence' | 'marked' | 'translation'> & {
      segment: string | null;
      files: Record<number, ImportedFile> | null;
    }
  > = await db.query(
    `SELECT o.card_id, o.sentence, o.marked, o.translation, s.public_id AS segment,
            (SELECT json_object_agg(f.file, json_build_array(f.name, f.size))
               FROM "StudyOwnFile" f WHERE f.card_id = o.card_id) AS files
       FROM "StudyOwnScene" o LEFT JOIN "Segment" s ON s.id = o.segment_id WHERE o.card_id = ANY($1::bigint[])`,
    [cardIds],
  );
  return new Map(
    rows.map(({ card_id, segment, sentence, marked, translation, files }) => [
      card_id,
      {
        sentence: sentence ?? undefined,
        marked: marked ?? undefined,
        translation: translation ?? undefined,
        // The name that the site gives to the picture of a scene says which one it is.
        ...(segment ? { picture: [`${segment}.webp`, 0] } : {}),
        ...Object.fromEntries(OWN_FILES.flatMap((file, place) => (files?.[place] ? [[file, files[place]]] : []))),
      },
    ]),
  );
}
