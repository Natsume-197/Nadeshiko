import { handleApiError } from '~/utils/apiError';
import { sendWhatWaits } from '~/utils/studyQueue';

/** Something a page reads from the server. The last request wins, and what was there stays until its answer comes. */
export function useStatsRequest<T>(source: string, ask: (signal: AbortSignal) => Promise<T>) {
  const account = userStore();
  const data = shallowRef<T | null>(null);
  const loading = ref(false);
  const failed = ref(false);
  let latest: AbortController | undefined;

  async function load(): Promise<void> {
    latest?.abort();
    const turn = new AbortController();
    latest = turn;
    loading.value = true;
    failed.value = false;
    try {
      await sendWhatWaits(Number(account.userId));
      const answer = await ask(turn.signal);
      if (!turn.signal.aborted) data.value = answer;
    } catch (error) {
      if (turn.signal.aborted) return;
      failed.value = true;
      handleApiError(source, error, { toastKey: false });
    } finally {
      if (latest === turn) loading.value = false;
    }
  }

  function clear(): void {
    latest?.abort();
    data.value = null;
    loading.value = false;
    failed.value = false;
  }
  onBeforeUnmount(clear);

  return { data, loading, failed, load, clear };
}
