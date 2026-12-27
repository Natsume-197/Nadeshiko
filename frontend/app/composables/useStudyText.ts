import { handleApiError } from '~/utils/apiError';
import { stretchOf, type TextFound, textApi } from '~/utils/studyText/api';
import { type ReadText, type TextProblem, UnusableTextError } from '~/utils/studyText/file';

/**
 * A text of the reader's on its way to being a deck: it is read on their device, its sentences go to the server a
 * stretch at a time, and what comes back is what there is to learn in it.
 */
export function useStudyText() {
  const account = userStore();
  /** `stopped`: the server could not be reached, and it can go on from there. */
  const stage = ref<'choosing' | 'reading' | 'sending' | 'stopped' | 'ready'>('choosing');
  const problem = ref<TextProblem | null>(null);
  const text = shallowRef<ReadText | null>(null);
  const sent = ref(0);
  const id = ref<number | null>(null);
  const found = shallowRef<TextFound | null>(null);
  let turn = new AbortController();

  function clear(): void {
    turn.abort();
    stage.value = 'choosing';
    problem.value = null;
    text.value = null;
    sent.value = 0;
    id.value = null;
    found.value = null;
  }
  onScopeDispose(clear);

  async function open(read: () => ReadText | Promise<ReadText>): Promise<void> {
    clear();
    const mine = new AbortController();
    turn = mine;
    stage.value = 'reading';
    try {
      const got = await read();
      if (mine.signal.aborted) return;
      text.value = got;
    } catch (error) {
      if (mine.signal.aborted) return;
      stage.value = 'choosing';
      problem.value = error instanceof UnusableTextError ? error.problem : 'damaged';
      return;
    }
    await send();
  }

  /** Sends what is left of it. */
  async function send(): Promise<void> {
    const { signal } = turn;
    const { name, sentences } = text.value ?? { name: '', sentences: [] };
    const reader = Number(account.userId);
    stage.value = 'sending';
    try {
      if (id.value === null) {
        const started = await textApi.start(name, reader);
        if (signal.aborted) return;
        id.value = started.id;
      }
      while (sent.value < sentences.length) {
        const answer = await textApi.add(id.value, sent.value, stretchOf(sentences, sent.value), reader, signal);
        if (signal.aborted) return;
        sent.value = answer.sentences;
      }
      const there = await textApi.look(id.value, signal);
      if (signal.aborted) return;
      if (there.words === 0) {
        clear();
        problem.value = 'none';
        return;
      }
      found.value = there;
      stage.value = 'ready';
    } catch (error) {
      if (signal.aborted) return;
      stage.value = 'stopped';
      handleApiError('study:text-failed', error, { toastKey: false });
    }
  }

  return { stage, problem, text, sent, id, found, open, send, clear };
}
