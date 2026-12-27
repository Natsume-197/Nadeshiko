import { OLDEST_ADDON } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { type AnkiOwnState, MAX_OWN_NOTES, type OwnNote, type OwnNoteType } from '@brigadasos/nadeshiko-shared/ankiOwn';
import { handleApiError } from '~/utils/apiError';
import { posthog } from '~/utils/posthogClient';
import type { ExportedCard, StudySettings } from '~/utils/study';
import { faceFiles } from '~/utils/studyCardFace';
import { asksWith } from '~/utils/studyNoteType';
import { glossLanguageFor } from '~/utils/wordCard';

const API = '/v1/user/anki/own';
/** Doing any of these again changes nothing. */
const REPEATED = { retry: 2, retryDelay: 1_000, timeout: 60_000 };

type Page = { cards: ExportedCard[]; next: string | null; settings: StudySettings };

/** Whether an add-on is at least that version. */
const isFrom = (version: string, least: string): boolean => {
  const [a, b] = [version, least].map((one) => one.split('.').map(Number)) as [number[], number[]];
  const at = b.findIndex((part, i) => (a[i] || 0) !== part);
  return at < 0 || (a[at] || 0) > (b[at] ?? 0);
};

/** One page makes the notes, however many places ask for it. */
let making: Promise<void> | null = null;

/**
 * The words that the reader studies here, in a deck of their own in their Anki. Their notes are made here, in any browser
 * of theirs, because here are the languages, the readings and the names that they see; the rest needs no page open.
 */
export function useAnkiOwn() {
  const account = userStore();
  const { locale } = useI18n();
  const { links } = useAnkiAddon();
  const { cardTags } = useStudyFace();
  const { noteType, fields } = useNadeshikoNotes();
  const known = useState<(AnkiOwnState & { reader: string | null }) | null>('nd-anki-own', () => null);
  const state = computed(() => (known.value?.reader === account.userId ? known.value : null));
  const busy = ref(false);
  /** None of their Ankis can do it until its add-on is updated. */
  const isTooOld = computed(
    () => links.value.length > 0 && !links.value.some(({ about }) => isFrom(about.addon, OLDEST_ADDON)),
  );

  const heard = (reader: string | null, found: AnkiOwnState) => {
    if (account.userId === reader) known.value = { ...found, reader };
  };

  function noteOf(card: ExportedCard, { options }: StudySettings, type: OwnNoteType): OwnNote | null {
    const { content } = card;
    if (!content) return null;
    const face = { ...content, meaning: card.meaning, note: card.note };
    const values = fields(face, asksWith(options.front, content.ambiguous));
    const { picture, sound, word, words } = faceFiles(face);
    return {
      key: card.key,
      fields: Object.fromEntries(type.fields.map((name, i) => [name, values[i] ?? '']).filter(([, html]) => html)),
      tags: cardTags(content),
      media: [picture, sound, word, ...words]
        .filter((file) => file !== null)
        // Those that the reader brought are asked by their name: their address is only for this visit.
        .map(({ name, url }) => (url.startsWith('https://') ? { name, url } : { name })),
    };
  }

  const pageAfter = (after: string) =>
    $fetch<Page>(`${API}/cards`, { query: { after, locale: glossLanguageFor(locale.value) }, ...REPEATED });

  async function makeAll(reader: string | null): Promise<void> {
    let after: string | null = '0';
    while (after !== null && account.userId === reader && state.value?.on) {
      const page: Page = await pageAfter(after);
      const type = noteType(page.settings.options) as OwnNoteType;
      const notes = page.cards.flatMap((card) => noteOf(card, page.settings, type) ?? []).slice(0, MAX_OWN_NOTES);
      if (notes.length > 0) {
        const body = { reader: Number(reader), notes };
        heard(reader, await $fetch<AnkiOwnState>(`${API}/notes`, { method: 'POST', body, ...REPEATED }));
      }
      after = page.next;
    }
  }

  /** Makes the notes that are missing. If it is cut, the next visit goes on. */
  async function make(): Promise<void> {
    if (!state.value?.on || state.value.lacking === 0) return;
    making ??= makeAll(account.userId).finally(() => {
      making = null;
    });
    try {
      await making;
    } catch (error) {
      handleApiError('anki-own:notes-failed', error, { toastKey: false });
    }
  }

  /** How it is, and what is missing after what the reader has just studied. */
  async function keepUp(): Promise<void> {
    if (!account.isLoggedIn) return;
    const reader = account.userId;
    try {
      heard(reader, await $fetch<AnkiOwnState>(API, REPEATED));
    } catch (error) {
      handleApiError('anki-own:load-failed', error, { toastKey: false });
      return;
    }
    await make();
  }

  async function turn(on: boolean): Promise<void> {
    if (busy.value) return;
    busy.value = true;
    const reader = account.userId;
    try {
      // Past the last card, for the settings alone.
      const type = on ? noteType((await pageAfter(String(Number.MAX_SAFE_INTEGER))).settings.options) : undefined;
      const body = { reader: Number(reader), on, type };
      heard(reader, await $fetch<AnkiOwnState>(API, { method: 'PUT', body, ...REPEATED }));
      posthog.capture('anki_own_words', { on });
    } catch (error) {
      handleApiError('anki-own:not-saved', error);
    } finally {
      busy.value = false;
    }
    await make();
  }

  return { state, busy, isTooOld, keepUp, turn };
}
