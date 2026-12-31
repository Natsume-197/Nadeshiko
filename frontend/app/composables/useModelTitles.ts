import { handleApiError } from '~/utils/apiError';
import { type ModelProgress, type ModelTitle, type ModelTitles, saidWordsApi } from '~/utils/saidWords';

const EVERY_MS = 3_000;

/** The titles that our model reads, kept while an admin goes from the list to a title and back. How the queue goes is asked for
 * while there is one. */
export function useModelTitles() {
  const { t } = useI18n();
  const { formatNumber } = useFormat();
  const state = useState<ModelTitles | null>('admin:model-titles', () => null);
  const failed = ref(false);
  const titles = computed(() => state.value?.titles ?? []);
  const run = computed(() => state.value?.run ?? null);
  const isRunning = computed(() => run.value !== null);
  const isConnected = computed(() => state.value !== null && state.value.problem !== 'unconnected');
  const isStopping = ref(false);

  /** Whether it was answered. */
  async function ask(request: () => Promise<ModelTitles>, source: string): Promise<boolean> {
    try {
      state.value = await request();
      failed.value = false;
      return true;
    } catch (error) {
      failed.value = state.value === null;
      handleApiError(source, error, { toastKey: failed.value ? false : undefined });
      return false;
    }
  }
  const load = () => ask(saidWordsApi.titles, 'admin:model-titles-failed');

  /** Puts them in the queue. They show in it from the start. */
  async function start(ids: readonly string[]) {
    const before = state.value;
    if (!before || ids.length === 0) return;
    const chosen = new Set(ids);
    state.value = {
      ...before,
      titles: before.titles.map((title) =>
        chosen.has(title.publicId) ? { ...title, state: 'waiting', progress: 0 } : title,
      ),
    };
    if (!(await ask(() => saidWordsApi.run(ids), 'admin:model-run-failed'))) state.value = before;
  }

  async function stop() {
    isStopping.value = true;
    await ask(saidWordsApi.stop, 'admin:model-stop-failed');
    isStopping.value = false;
  }

  /** What is already known to have changed in some titles. */
  function patch(
    known: ReadonlyArray<Partial<ModelTitle> & Pick<ModelTitle, 'publicId'>>,
    more: Partial<ModelProgress> = {},
  ) {
    if (!state.value) return;
    const found = new Map(known.map((title) => [title.publicId, title]));
    state.value = {
      ...state.value,
      ...more,
      titles: titles.value.map((title) => ({ ...title, ...found.get(title.publicId) })),
    };
  }

  async function follow() {
    const before = run.value;
    if (!before || document.hidden) return;
    try {
      const { titles: moving, ...progress } = await saidWordsApi.progress();
      patch(moving, progress);
    } catch (error) {
      handleApiError('admin:model-progress-failed', error, { toastKey: false });
      return;
    }
    if (isRunning.value) return;
    await load();
    if (!state.value?.problem)
      useToastSuccess(t('adminWords.done', { count: formatNumber(before.titles) }, before.titles));
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  let isGone = false;
  function next() {
    clearTimeout(timer);
    if (isGone || !isRunning.value) return;
    timer = setTimeout(async () => {
      await follow();
      next();
    }, EVERY_MS);
  }
  onMounted(async () => {
    await load();
    next();
  });
  watch(isRunning, next);
  onBeforeUnmount(() => {
    isGone = true;
    clearTimeout(timer);
  });

  return { state, titles, run, failed, isRunning, isConnected, isStopping, load, start, stop, patch };
}
