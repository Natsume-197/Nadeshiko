import { isRecord } from '~/utils/studyImport/cards';
import type { AskAnki } from '~/utils/studyImport/ankiLive';
import { AnkiRefusedError, isBlockedByBrowser } from '~/utils/studyImport/ankiRefusal';

/** The Anki open on this computer, once it lets us in. */
export function useOpenAnki(): () => Promise<AskAnki> {
  const anki = ankiStore();

  const askAnki: AskAnki = async (action, params) => {
    const answer = await anki.executeAction(action, params, { silent: true });
    if (answer && !answer.error) return answer.result;
    const refusal = anki.connectFailure ?? 'unreachable';
    throw new AnkiRefusedError(refusal === 'unreachable' && (await isBlockedByBrowser()) ? 'browser' : refusal);
  };

  return async () => {
    const allowed = await askAnki('requestPermission');
    if (!isRecord(allowed) || allowed.permission !== 'granted') throw new AnkiRefusedError('permission_denied');
    if (allowed.requireApikey) throw new AnkiRefusedError('key');
    return askAnki;
  };
}
