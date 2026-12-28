import { quotedForAnki } from '@brigadasos/nadeshiko-shared/ankiAddon';

/** Which cards of Anki, as the reader picks them. `written` is a search of their own, and then decks and type say nothing. */
export interface AnkiCardsChoice {
  decks: string[];
  type: string;
  written: string;
  withoutNew: boolean;
  withoutSuspended: boolean;
}

const EVERYTHING = 'deck:*';
const NEW = '-is:new';
const SUSPENDED = '-is:suspended';

const unquoted = (text: string) => text.slice(1, -1).replace(/\\(.)/g, '$1');

/** The search that finds them in Anki. */
export function ankiSearch({ decks, type, written, withoutNew, withoutSuspended }: AnkiCardsChoice): string {
  const ours = decks.map((deck) => `deck:${quotedForAnki(deck)}`).join(' OR ');
  const cards = written.trim()
    ? [written.trim()]
    : [decks.length > 1 ? `(${ours})` : ours, type && `note:${quotedForAnki(type)}`].filter(Boolean);
  if (cards.length === 0) cards.push(EVERYTHING);
  const said = new Set(written.split(/\s+/));
  const filters = [withoutNew && NEW, withoutSuspended && SUSPENDED].filter((one) => one && !said.has(one));
  return [...cards, ...filters].join(' ');
}

const NAME = String.raw`"(?:[^"\\]|\\.)*"`;
const OURS = new RegExp(
  String.raw`^(?:(deck:${NAME})|\((deck:${NAME}(?: OR deck:${NAME})+)\))?(?:(?:^| )note:(${NAME}))?$`,
);

const FILTERS = /(?:(?:^|\s+)-is:(?:new|suspended))*$/;

/** What the reader had picked, from the search that was saved. */
export function readAnkiSearch(search: string): AnkiCardsChoice {
  const [filters = ''] = FILTERS.exec(search.trim()) ?? [];
  const cards = search.trim().slice(0, search.trim().length - filters.length);
  const ours = cards === EVERYTHING ? [] : OURS.exec(cards);
  return {
    decks: ((ours?.[1] ?? ours?.[2] ?? '').match(new RegExp(NAME, 'g')) ?? []).map(unquoted),
    type: ours?.[3] ? unquoted(ours[3]) : '',
    written: ours ? '' : cards,
    withoutNew: filters.includes(NEW),
    withoutSuspended: filters.includes(SUSPENDED),
  };
}
