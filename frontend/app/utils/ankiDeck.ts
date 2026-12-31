import {
  type AnkiDeckAnswer,
  type AnkiDeckRules,
  type AnkiDeckSession,
  type AnkiDeckState,
  type AnkiDrawnCards,
  type SavedDeckAnswer,
  SITE_FONT_AWESOME,
} from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { StudySchedule } from '@brigadasos/nadeshiko-shared/study';
import type { StudyImport } from '@brigadasos/nadeshiko-shared/studyImport';
import { cardTemplatePath } from '#shared/utils/cardTemplates';
import { apiErrorStatus } from '~/utils/apiError';
import { type CardSide, type DrawnCard, replayButton } from '~/utils/cardFrame';
import { deviceTimeZone, type StudyCard, type StudySettings } from '~/utils/study';
import { sendChange, sendDeed } from '~/utils/studyChanges';
import { Outbox } from '~/utils/studyQueue';

/** The Anki decks that the reader reviews on the site too: what the server is asked, the answers that wait here, and their
 * cards as Anki draws them. */

const API = '/v1/user/anki/deck';
const TIMEOUT_MS = 20_000;
/** Doing any of these again changes nothing. */
const REPEATED = { retry: 2, retryDelay: 1_000, timeout: TIMEOUT_MS };

export type DeckAnswer = Omit<AnkiDeckAnswer, 'card'> & { key: string };

/** `reader` is the account a page belongs to. */
export const ankiDeckApi = {
  state: () => $fetch<AnkiDeckState>(API, { timeout: TIMEOUT_MS }),
  choose: (name: string, reader: number) =>
    sendChange<AnkiDeckState>(API, { method: 'PUT', body: { name, reader }, ...REPEATED }),
  /** Goes on with one that stopped because its Anki had not come for months. */
  resume: (deck: number, reader: number) =>
    sendChange<AnkiDeckState>(API, { method: 'PATCH', body: { deck, reader }, ...REPEATED }),
  /** It stays here without its Anki, which is done as an import. */
  keep: (deck: number, reader: number) =>
    $fetch<{ import: StudyImport }>(`${API}/keep`, {
      method: 'POST',
      body: { deck, timeZone: deviceTimeZone(), reader },
      retry: 0,
      timeout: TIMEOUT_MS,
    }),
  /** What the cards of one that left Anki had of their own there, and has not come, stays there. */
  leaveKept: (id: number, reader: number) =>
    sendChange<AnkiDeckState>(`${API}/kept/${id}`, { method: 'DELETE', body: { reader }, ...REPEATED }),
  /** `deck` is the only one to study, by its number among all the decks of the reader. */
  session: (have: readonly string[], deck: number | undefined, reader: number) =>
    $fetch<AnkiDeckSession & { settings: StudySettings }>(`${API}/session`, {
      method: 'POST',
      body: { have: have.map(Number), deck, reader },
      timeout: TIMEOUT_MS,
    }),
  /** `done`: the reader stops here, so Anki can take these at once. */
  reviews: (answers: DeckAnswer[], done: boolean, reader: number) =>
    sendDeed<{ results: SavedDeckAnswer[] }>(
      `${API}/reviews`,
      { reviews: answers.map(({ key, ...answer }) => ({ ...answer, card: Number(key) })), done, reader },
      // It outlives the page, which they may have just closed. So does `done`.
      { keepalive: true, retry: 0, timeout: TIMEOUT_MS },
    ),
  undo: (clientId: string, reader: number) =>
    sendDeed(`${API}/undo`, { clientId, reader }, { retry: 0, timeout: TIMEOUT_MS }),
  /** The same, when all of them are there already. */
  done: (reader: number) => $fetch(`${API}/done`, { method: 'POST', body: { reader }, keepalive: true, ...REPEATED }),
};

/** The answers to their decks that this device has not sent yet. `isDone`: nobody goes on reviewing it here. */
export const deckOutbox = (
  reader: number,
  {
    isDone = () => true,
    taken,
    gone,
  }: { isDone?: () => boolean; taken?: (clientId: string) => void; gone?: () => void } = {},
) =>
  new Outbox<DeckAnswer>(reader, `nd-anki-deck-outbox:${reader}:`, {
    async reviews(answers) {
      const { results } = await ankiDeckApi.reviews(answers, isDone(), reader);
      if (results.some(({ status }) => status === 'unknown')) gone?.();
      return { results: results.map(({ card, ...saved }) => ({ ...saved, key: String(card) })) };
    },
    async undo(clientId) {
      try {
        await ankiDeckApi.undo(clientId, reader);
      } catch (error) {
        // Anki has it already. Asking again would change nothing, and hold back the answers that come after.
        if (apiErrorStatus(error) !== 409) throw error;
        taken?.(clientId);
      }
    },
  });

/** A card that is drawn in a frame, as it goes on the table. */
export interface FramedCard extends DrawnCard {
  key: string;
  schedule: StudySchedule;
}
/** One of these decks, with the rules of its day at hand: the next ones may come with others, from another day. */
export interface DeckCard extends FramedCard {
  deck: number;
  rules: AnkiDeckRules;
}
/** One of these, and not of the cards that are studied here. */
export const isDeckCard = (card: object): card is DeckCard => 'rules' in card;

/** What goes in the frame of a card: one of these decks, or one of here that came from Anki and looks as it did there. */
export function framedOf(card: DeckCard | StudyCard): FramedCard | null {
  if (isDeckCard(card)) return card;
  const { drawn, key, schedule } = card;
  return drawn ? { ...drawn, key, schedule } : null;
}

// Senren comes with 22 MB of fonts, and a deck has another address every day. The site has them in slices, always in the
// same place, and its icons too.
const SENREN = cardTemplatePath('senren');
const SENREN_FONTS =
  /@font-face\s*\{\s*font-family:\s*(?:klee|notosansjp|notoserifjp);\s*src:\s*url\("_(?:KleeOne-SemiBold|NotoSansJP|NotoSerifJP)\.ttf"\);\s*\}/g;

/** The styles of a note type, as HTML. */
export function stylesOf(css: string): string {
  const rest = css.replace(SENREN_FONTS, '');
  return `${rest === css ? '' : `<link rel="stylesheet" href="${SENREN}site.css">`}<style>${rest}</style>`;
}

/** The cards of a session. `cardOrigin` is the host that has their files. */
export function deckCards({ cards, rules, styles }: AnkiDrawnCards, cardOrigin: string): DeckCard[] {
  const sheets = Object.fromEntries(Object.entries(styles).map(([style, css]) => [style, stylesOf(css)]));
  return cards.flatMap(({ id, style, rules: which, pass, ...card }) => {
    const own = rules[which];
    return own
      ? [
          {
            ...card,
            key: String(id),
            styles: sheets[style] ?? stylesOf(''),
            rules: own,
            folder: `${cardOrigin}/d/${pass}/`,
          },
        ]
      : [];
  });
}

// Nothing here goes over a card more than once: it can be anybody's, and as long as they like.
const PICTURE = /<img\b[^<>]*?[\s"']src=("[^"<>]+"|'[^'<>]+'|[^\s"'<>]+)/gi;
/** Not the name of a file: something of another site, or written in the card itself. */
const ELSEWHERE = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;
const SOUND = /\[anki:play:([qa]):(\d+)\]/g;
const TYPED = /\[\[type:[^[\]]*\]\]/g;

/** One side as Anki hands it to its page: with its styles and its buttons. */
export function deckSide({ front, back, styles, bodyClass, sounds }: DrawnCard, isBack: boolean): CardSide {
  const html = (isBack ? back : front)
    // Without a file it is a synthetic voice, which there is only in Anki.
    .replace(SOUND, (_, side: 'q' | 'a', index: string) =>
      sounds[side === 'q' ? 'front' : 'back'][Number(index)] ? replayButton(side, Number(index)) : '',
    )
    .replace(TYPED, '')
    .replaceAll(SITE_FONT_AWESOME, `${SENREN}font-awesome/`);
  return { html: styles + html, bodyClass, back: isBack, isOwn: true };
}

/** Where one of its sounds is, or null for one that is not here. */
export function deckSound({ sounds, folder }: DrawnCard, side: 'q' | 'a', index: number): string | null {
  const name = sounds[side === 'q' ? 'front' : 'back'][index];
  return name ? folder + encodeURIComponent(name) : null;
}
/** The sounds of one side, in order. */
export const deckSounds = (card: DrawnCard, side: 'q' | 'a'): string[] =>
  card.sounds[side === 'q' ? 'front' : 'back'].flatMap((_, index) => deckSound(card, side, index) ?? []);
/** All it has to say. */
export const allSounds = (card: DrawnCard): string[] => [...deckSounds(card, 'q'), ...deckSounds(card, 'a')];

/** The pictures of a card, to have them before it shows. */
export const deckPictures = ({ front, back }: DrawnCard): string[] =>
  [...(front + back).matchAll(PICTURE)]
    .map(([, name = '']) => name.replace(/^["']|["']$/g, '').replaceAll('&amp;', '&'))
    .filter((name) => !ELSEWHERE.test(name));

/**
 * The cards that a page of this device began to draw and never said that it had. A card is a program: in most browsers one
 * that never ends stops the page around it too, and nothing but this is left to know which one it was.
 */
export function unfinishedCards(reader: number) {
  const name = `nd-anki-unfinished:${reader}`;
  function read(): string[] {
    try {
      const keys: unknown = JSON.parse(localStorage.getItem(name) ?? '[]');
      return Array.isArray(keys) ? keys : [];
    } catch {
      return [];
    }
  }
  function write(keys: string[]) {
    try {
      if (keys.length > 0) localStorage.setItem(name, JSON.stringify(keys));
      else localStorage.removeItem(name);
    } catch {
      // A full storage only costs the warning.
    }
  }
  return {
    has: (key: string) => read().includes(key),
    add: (key: string) => write([...read().filter((one) => one !== key), key]),
    drop: (key: string) => write(read().filter((one) => one !== key)),
  };
}

/** A deck inside another one is called `Mining::Old`. */
export const deckName = (name: string) => name.replaceAll('::', ' › ');

/** The date of `now` on this device, `2027-01-15`. */
function dateOf(now: number): string {
  const day = new Date(now);
  const part = (value: number) => String(value).padStart(2, '0');
  return `${day.getFullYear()}-${part(day.getMonth() + 1)}-${part(day.getDate())}`;
}

/** The study days that have their cards here, today's included. Anki's begin at four in the morning. */
export const deckDays = (until: string, now = Date.now()): number =>
  Math.max(1, 1 + Math.round((Date.parse(until) - Date.parse(dateOf(now - 4 * 3_600_000))) / 86_400_000));
