import { type AnkiNoteType, drawAnkiCard } from '@brigadasos/nadeshiko-shared/ankiTemplate';
import { unpackText } from '@brigadasos/nadeshiko-shared/packText';
import type { StudyLook } from '@brigadasos/nadeshiko-shared/studyApi';
import type { NoteText } from '@brigadasos/nadeshiko-shared/studyImport';
import { stylesOf } from '~/utils/ankiDeck';
import { apiErrorStatus } from '~/utils/apiError';
import type { DrawnCard } from '~/utils/cardFrame';
import { reportError } from '~/utils/reportError';
import { type StudyCard, studyApi } from '~/utils/study';

/** A kind of note, with its styles as the frame takes them. */
interface NoteKind {
  type: AnkiNoteType;
  styles: string;
}

/** What the reader's browser packed when it read their file. */
const open = async <T>(packed: string): Promise<T> => JSON.parse(await unpackText(packed));

/** Null when it goes wrong, as it can with something that our reader of files did not write. */
async function tried<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    reportError('study:look-failed', error);
    return null;
  }
}

/** Draws the cards that came in a file from Anki as they looked there, for the same frame as the ones that are in step with
 * it. One that can't be drawn is left to our design. */
export function useAnkiLooks() {
  const { cardOrigin } = useRuntimeConfig().public;
  /** Each one is asked for once: they never change. */
  const kinds = new Map<number, Promise<NoteKind | null>>();

  async function askForKind(id: number): Promise<NoteKind | null> {
    const asked = await studyApi.noteType(id).catch((error) => {
      // It went with its import.
      if (apiErrorStatus(error) === 404) return null;
      throw error;
    });
    return (
      asked &&
      tried(async () => {
        const type = await open<AnkiNoteType>(asked.data);
        return { type, styles: stylesOf(type.css) };
      })
    );
  }
  function kindOf(id: number): Promise<NoteKind | null> {
    const kind = kinds.get(id) ?? askForKind(id);
    kinds.set(id, kind);
    kind.catch(() => kinds.delete(id));
    return kind;
  }

  async function draw({ type, note, ord, deck, data, pass }: StudyLook): Promise<DrawnCard | null> {
    const kind = await kindOf(type);
    return (
      kind &&
      tried(async () => {
        const { fields, tags = '' } = await open<NoteText>(data);
        // Only Anki knows the number of the card itself. This one is no other card's.
        const card = { values: fields, tags, id: note + ord, ord, deck };
        return { ...drawAnkiCard(kind.type, card), styles: kind.styles, folder: `${cardOrigin}/d/${pass}/` };
      })
    );
  }

  /** The card with what its frame shows, when it has a look of its own. */
  async function withLook(card: StudyCard): Promise<StudyCard> {
    const drawn = card.look && cardOrigin ? await draw(card.look) : null;
    return drawn ? { ...card, drawn } : card;
  }

  return { withLook };
}
