import type { AnkiNoteSnapshot } from '~/stores/anki';

export interface LeechMetadata {
  decks: string[];
  lapses?: number;
  lastLapse: number | null;
}

export type Invoke = (
  action: string,
  params: object,
  options: { silent: boolean },
) => Promise<{ result?: unknown; error?: unknown } | null>;
type Card = { cardId: number; note: number; deckName: string; queue?: number; lapses?: number };
type Review = { id: number; ease: number; type: number };

export async function readLastLapses(ids: number[], invoke: Invoke): Promise<Record<number, number> | null> {
  const dates: Record<number, number> = {};
  if (!ids.length) return dates;
  const reviews = (await invoke('getReviewsOfCards', { cards: ids }, { silent: true }).catch(() => null))
    ?.result as Record<number, Review[]> | null;
  if (!reviews) return null;
  for (const id of ids) {
    for (const review of reviews?.[id] ?? []) {
      if (review.type === 1 && review.ease === 1 && review.id > (dates[id] ?? 0)) dates[id] = review.id;
    }
  }
  return dates;
}

/** Keep review logs local. Only Again on a review counts, not learning or relearning steps. */
export async function readLeechMetadata(
  noteIds: number[],
  invoke: Invoke,
  onNote?: (snapshot: AnkiNoteSnapshot, lapses: number, details: LeechMetadata) => void,
  options: { deferReviews?: boolean; cardIds?: number[] } = {},
) {
  const metadata: Record<number, LeechMetadata> = {};
  if (!noteIds.length) return metadata;
  const silent = { silent: true };
  const notes = options.cardIds
    ? null
    : ((await invoke('notesInfo', { notes: noteIds }, silent))?.result as Array<{
        noteId: number;
        cards: number[];
        tags: string[];
        modelName: string;
        fields: Record<string, { value: string }>;
      }> | null);
  if (onNote && (!Array.isArray(notes) || notes.length !== noteIds.length || notes.some((n) => !n?.noteId))) {
    throw new Error('Incomplete notesInfo');
  }
  const ids = options.cardIds ?? notes?.flatMap((note) => note?.cards ?? []) ?? [];
  if (!ids.length) return metadata;
  // Without fields, Anki renders both faces and sends the CSS for every card.
  // Keep those expensive reads for the note the reader opens.
  const fields = ['cardId', 'note', 'deckName', 'queue', 'lapses'];
  let response = await invoke('cardsInfo', { cards: ids, fields }, silent);
  // Older AnkiConnect releases reject the extra argument. Do not repeat a timeout.
  if (response?.error && /fields|unexpected keyword|invalid param/i.test(String(response.error))) {
    response = await invoke('cardsInfo', { cards: ids }, silent);
  }
  const cards = response?.result as Card[] | null;
  if (onNote && (!Array.isArray(cards) || cards.length !== ids.length || cards.some((c) => !c?.note))) {
    throw new Error('Incomplete cardsInfo');
  }
  if (!cards?.length) return metadata;
  const dates = options.deferReviews ? {} : await readLastLapses(ids, invoke);
  const suspended = new Map<number, number[]>();
  for (const card of cards) {
    if (!card?.note) continue;
    if (onNote && card.queue === -1) {
      const siblings = suspended.get(card.note) ?? [];
      siblings.push(card.cardId);
      suspended.set(card.note, siblings);
    }
    const entry: LeechMetadata = metadata[card.note] ?? { decks: [], lastLapse: null };
    metadata[card.note] = entry;
    if (typeof card.lapses === 'number') entry.lapses = Math.max(entry.lapses ?? 0, card.lapses);
    if (card.deckName && !entry.decks.includes(card.deckName)) entry.decks.push(card.deckName);
    const date = dates?.[card.cardId];
    if (date && date > (entry.lastLapse ?? 0)) entry.lastLapse = date;
  }
  if (onNote) {
    for (const note of notes ?? []) {
      const details = metadata[note.noteId];
      if (!details) continue;
      onNote(
        {
          noteId: note.noteId,
          modelName: note.modelName,
          fields: Object.fromEntries(Object.entries(note.fields ?? {}).map(([key, field]) => [key, field.value])),
          tags: note.tags ?? [],
          cards: note.cards,
          suspendedCardIds: suspended.get(note.noteId) ?? [],
        },
        details.lapses ?? 0,
        details,
      );
    }
  }
  return metadata;
}
