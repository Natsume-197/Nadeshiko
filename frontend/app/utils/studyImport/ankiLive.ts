import { type AnkiAnswer, type AnkiOwn, ankiSettings } from '@brigadasos/nadeshiko-shared/ankiCards';
import type { AnkiNoteType } from '@brigadasos/nadeshiko-shared/ankiTemplate';
import { studyDayOf, studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import { escapeAnkiTerm } from '~/utils/ankiMining';
import {
  ankiCards,
  type AnkiChoice,
  type AnkiOverview,
  type AnkiRow,
  decksWith,
  describeKind,
  mainDeck,
  type NoteKind,
  SAMPLES,
  spread,
} from '~/utils/studyImport/anki';
import { isRecord, numberOf, type ReadCards, recordsOf } from '~/utils/studyImport/cards';
import { type NoteLooks, noteLooks } from '~/utils/studyImport/looks';
import { liveMedia } from '~/utils/studyImport/ownFiles';

/** The cards of the Anki open on this computer, through its AnkiConnect add-on. */

/** Asks AnkiConnect for something; fails when it does not answer. */
export type AskAnki = (action: string, params?: Record<string, unknown>) => Promise<unknown>;

/** Cards asked for at a time. Anki does nothing else meanwhile, so not too many. */
const BATCH = 100;
/** All that is needed of a card. Without this AnkiConnect also draws both its sides, which takes much longer. */
const CARD_PARTS = ['cardId', 'note', 'modelName', 'fields', 'ord', 'type', 'queue', 'due', 'interval'];
/** Days from today, before and after, where a card's date can be. */
const FURTHEST_DAY = 40_000;
/** Anki's usual hour for a new day: AnkiConnect does not tell the reader's. */
const DAY_START = 4;

const idsOf = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((id): id is number => Number.isSafeInteger(id)) : [];

/** Several searches in one request. */
async function search(
  ask: AskAnki,
  action: 'findNotes' | 'findCards',
  queries: readonly string[],
): Promise<number[][]> {
  const actions = queries.map((query) => ({ action, params: { query }, version: 6 }));
  const answers = recordsOf(await ask('multi', { actions }));
  // Each has an answer of its own, and one that failed is not one that found nothing.
  const failed = queries.length !== answers.length || answers.some(({ error }) => error);
  if (failed) throw new Error(`Anki does not answer ${action}`);
  return answers.map(({ result }) => idsOf(result));
}

/** A search for a deck finds what is inside its own decks too. */
const onlyIn = (name: string) => `"deck:${escapeAnkiTerm(name)}" -"deck:${escapeAnkiTerm(name)}::*"`;
const ofKind = (name: string) => `"note:${escapeAnkiTerm(name)}"`;

/** The fields of a note or a card in their order. */
function fieldsOf(raw: unknown): Array<[name: string, value: string]> {
  return Object.entries(isRecord(raw) ? raw : {})
    .map(([name, field]) => ({
      name,
      value: isRecord(field) ? field.value : '',
      order: isRecord(field) ? field.order : 0,
    }))
    .sort((a, b) => (numberOf(a.order) ?? 0) - (numberOf(b.order) ?? 0))
    .map(({ name, value }) => [name, String(value ?? '')]);
}
const valuesOf = (raw: unknown): string[] => fieldsOf(raw).map(([, value]) => value);

/** The templates of a kind of note. AnkiConnect does not say when its cards are the gaps of a text, but then it has only one
 * template, which asks for them. */
async function typeOf(ask: AskAnki, name: string, fields: readonly string[]): Promise<AnkiNoteType> {
  const templates = await ask('modelTemplates', { modelName: name });
  const cards = Object.entries(isRecord(templates) ? templates : {}).map(([card, sides]) => {
    const { Front = '', Back = '' } = isRecord(sides) ? sides : {};
    return { name: card, front: String(Front), back: String(Back) };
  });
  const isCloze = cards.length === 1 && /\{\{(?:[^{}]*:)?cloze:/.test(cards[0]?.front ?? '');
  return { name, isCloze, css: '', fields: fields.map((field) => ({ name: field })), cards };
}

/** The same with its styles, and with the letters that an answer is typed in, which an older AnkiConnect does not say. */
async function dressed(ask: AskAnki, type: AnkiNoteType): Promise<AnkiNoteType> {
  const styling = await ask('modelStyling', { modelName: type.name });
  const fonts = await ask('modelFieldFonts', { modelName: type.name }).catch(() => null);
  return {
    ...type,
    css: String((isRecord(styling) && styling.css) || ''),
    fields: type.fields.map(({ name }) => {
      const letter = isRecord(fonts) && isRecord(fonts[name]) ? fonts[name] : {};
      return { name, ...(typeof letter.font === 'string' && { font: letter.font }), size: numberOf(letter.size) };
    }),
  };
}

async function namesOf(ask: AskAnki, action: 'deckNames' | 'modelNames'): Promise<string[]> {
  const names = await ask(action);
  return Array.isArray(names) ? names.map(String) : [];
}

/**
 * The number of today in their collection. AnkiConnect does not say it, but Anki can look for the cards that come back so
 * many days from now or later, and the number of this one's day is known.
 */
async function todayThere(ask: AskAnki, { card, due }: Pick<AnkiRow, 'card' | 'due'>): Promise<number> {
  let [near, far] = [-FURTHEST_DAY, FURTHEST_DAY];
  while (far - near > 1) {
    const days = Math.floor((near + far) / 2);
    const [found = []] = await search(ask, 'findCards', [`cid:${card} prop:due>=${days}`]);
    if (found.length > 0) near = days;
    else far = days;
  }
  return due - near;
}

export interface LiveAnki {
  overview: AnkiOverview;
  /** `progress` hears how many cards of how many have been read. */
  read: (choice: AnkiChoice, progress: (done: number, total: number) => void) => Promise<ReadCards>;
}

export async function readLiveAnki(ask: AskAnki, timeZone: string): Promise<LiveAnki> {
  const decks = await namesOf(ask, 'deckNames');
  const kindNames = await namesOf(ask, 'modelNames');
  const [studied = [], lent = [], ...found] = await search(ask, 'findNotes', [
    '-is:new',
    'deck:filtered',
    ...decks.map(onlyIn),
    ...kindNames.map(ofKind),
  ]);
  const isStudied = new Set(studied);
  const kindOf = new Map<number, string>();
  kindNames.forEach((name, index) => {
    for (const note of found[decks.length + index] ?? []) kindOf.set(note, name);
  });
  // A filtered deck only borrows its cards: they are found in their own deck too.
  const isLent = new Set(lent);
  const filtered = new Set<string>();
  for (const [index, deck] of decks.entries()) {
    const notes = found[index] ?? [];
    if (notes.length === 0 || notes.some((note) => !isLent.has(note))) continue;
    const setup = await ask('getDeckConfig', { deck });
    if (isRecord(setup) && setup.dyn) filtered.add(deck);
  }

  const kinds: NoteKind[] = [];
  for (const [index, name] of kindNames.entries()) {
    const notes = found[decks.length + index] ?? [];
    if (notes.length === 0) continue;
    const some = recordsOf(await ask('notesInfo', { notes: spread(notes, SAMPLES) }));
    const fields = fieldsOf(some[0]?.fields).map(([field]) => field);
    const samples = some.map((note) => valuesOf(note.fields));
    kinds.push({ id: name, name, fields, type: await typeOf(ask, name, fields), samples });
  }

  const groups = decks.flatMap((deck, index) => {
    if (filtered.has(deck)) return [];
    const counts = new Map<string, { notes: number; fresh: number }>();
    for (const note of found[index] ?? []) {
      const kind = kindOf.get(note);
      if (kind === undefined) continue;
      const count = counts.get(kind) ?? { notes: 0, fresh: 0 };
      counts.set(kind, { notes: count.notes + 1, fresh: count.fresh + (isStudied.has(note) ? 0 : 1) });
    }
    return [...counts].map(([kind, count]) => ({ deck, kind, ...count, cards: count.notes, freshCards: count.fresh }));
  });
  // The cards of a note are only counted where it can have more than one.
  const withSeveral = new Set(kinds.flatMap(({ id, type }) => (type.isCloze || type.cards.length > 1 ? [id] : [])));
  const several = groups.filter(({ kind }) => withSeveral.has(kind));
  if (several.length > 0) {
    const theirs = several.map(({ deck, kind }) => `${onlyIn(deck)} ${ofKind(kind)}`);
    const counted = await search(ask, 'findCards', [...theirs, ...theirs.map((one) => `${one} is:new`)]);
    several.forEach((group, at) => {
      group.cards = counted[at]?.length ?? 0;
      group.freshCards = counted[several.length + at]?.length ?? 0;
    });
  }

  const overview: AnkiOverview = {
    decks: decksWith(groups, (name) => name),
    kinds: kinds.map(describeKind),
    noHistory: false,
    noMedia: false,
  };

  /** Older versions of AnkiConnect do not know how to leave anything out. */
  let parts: { fields?: string[] } = { fields: CARD_PARTS };
  async function cardsInfo(cards: number[]): Promise<unknown> {
    try {
      return await ask('cardsInfo', { cards, ...parts });
    } catch (error) {
      if (!parts.fields) throw error;
      parts = {};
      return ask('cardsInfo', { cards });
    }
  }

  async function looksOf(some: readonly NoteKind[]): Promise<NoteLooks> {
    const whole: Array<Pick<NoteKind, 'id' | 'type'>> = [];
    for (const { id, type } of some) whole.push({ id, type: await dressed(ask, type) });
    return noteLooks(whole, await liveMedia(ask));
  }

  /** As the deck they study most is set up. The FSRS that gives its dates only shows in the cards it remembers, and the
   * preset has a place for the weights of the newest one that this Anki knows. */
  async function settingsFor(deck: string) {
    const preset = await ask('getDeckConfig', { deck });
    // An Anki without FSRS does not know that search.
    const [remembered = []] = await search(ask, 'findCards', ['prop:s>0']).catch(() => []);
    let fsrs: AnkiOwn['fsrs'] = studied.length > 0 ? false : undefined;
    if (remembered.length > 0) fsrs = isRecord(preset) && 'fsrsParams7' in preset ? 7 : 6;
    return ankiSettings(preset, { fsrs });
  }

  /** What each note says, asked for with the ones that come after it. */
  function noteReader({ cards }: ReadCards, looks: NoteLooks): NonNullable<ReadCards['noteOf']> {
    const notes = [...new Set(cards.flatMap(({ look }) => look?.note ?? []))];
    let near = new Map<number, Record<string, unknown>>();
    return async (note) => {
      if (!near.has(note)) {
        const from = notes.indexOf(note);
        const said = recordsOf(await ask('notesInfo', { notes: notes.slice(from, from + BATCH) }));
        near = new Map(said.map((one) => [Number(one.noteId), one]));
      }
      const { modelName, fields, tags } = near.get(note) ?? {};
      if (!isRecord(fields)) return undefined;
      return looks.noteOf(String(modelName), valuesOf(fields), Array.isArray(tags) ? tags.join(' ') : '');
    };
  }

  return {
    overview,
    async read(choice, progress) {
      const inside = new Set(groups.flatMap(({ deck, kind }) => (choice.decks.includes(deck) ? [kind] : [])));
      const looks = choice.asInAnki ? await looksOf(kinds.filter(({ id }) => inside.has(id))) : null;
      // Which files a scene of theirs has is seen when they are asked for.
      const cards = ankiCards(kinds, choice, () => 0, looks?.placeOf);
      const wanted = looks ? '' : ` (${Object.keys(choice.fields).map(ofKind).join(' OR ')})`;
      const ofDecks = await search(
        ask,
        'findCards',
        choice.decks.map((name) => onlyIn(name) + wanted),
      );
      const deckOf = new Map(ofDecks.flatMap((ids, index) => ids.map((id) => [id, choice.decks[index]] as const)));
      const all = [...deckOf.keys()];
      const total = all.length * 2;
      for (let from = 0; from < all.length; from += BATCH) {
        for (const info of recordsOf(await cardsInfo(all.slice(from, from + BATCH)))) {
          cards.add({
            card: Number(info.cardId),
            note: Number(info.note),
            kind: String(info.modelName),
            deck: deckOf.get(Number(info.cardId)),
            values: valuesOf(info.fields),
            ord: numberOf(info.ord) ?? 0,
            type: numberOf(info.type) ?? 0,
            queue: numberOf(info.queue) ?? 0,
            due: numberOf(info.due) ?? 0,
            interval: numberOf(info.interval) ?? 0,
          });
        }
        progress(Math.min(from + BATCH, all.length), total);
      }

      const history = new Map<number, AnkiAnswer[]>();
      const chosen = cards.ids();
      for (let from = 0; from < chosen.length; from += BATCH) {
        const logs = await ask('getReviewsOfCards', { cards: chosen.slice(from, from + BATCH) });
        for (const [card, log] of Object.entries(isRecord(logs) ? logs : {})) {
          const answers = recordsOf(log).map((review) => ({
            at: numberOf(review.id) ?? 0,
            ease: numberOf(review.ease) ?? 0,
            interval: numberOf(review.ivl) ?? 0,
            lastInterval: numberOf(review.lastIvl) ?? 0,
            factor: numberOf(review.factor) ?? 0,
            ms: numberOf(review.time) ?? 0,
            kind: numberOf(review.type) ?? 0,
          }));
          history.set(
            Number(card),
            answers.sort((a, b) => a.at - b.at),
          );
        }
        progress(all.length + Math.min(from + BATCH, chosen.length), all.length + chosen.length);
      }

      const main = mainDeck(overview, choice);
      const settings = main ? await settingsFor(main.name) : null;
      const dated = cards.dated();
      const firstDay = dated && studyDayOf(Date.now(), timeZone, DAY_START) - (await todayThere(ask, dated));
      // At noon it is the same day wherever the reader makes their day begin.
      const dayAt = (day: number) => (firstDay === undefined ? undefined : studyDayStart(firstDay + day, timeZone, 12));
      const read = cards.read((card) => history.get(card) ?? [], dayAt, settings);
      return looks ? { ...read, types: looks.types, noteOf: noteReader(read, looks) } : read;
    },
  };
}
