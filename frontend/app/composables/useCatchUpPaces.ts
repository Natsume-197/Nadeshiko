import { handleApiError } from '~/utils/apiError';
import { posthog } from '~/utils/posthogClient';
import { type CatchUpChoice, offersCatchUp, workloadApi } from '~/utils/studyWorkload';

/** Coming back to a pile of reviews: the day begins at their usual pace, and the others are there to choose. Where the day
 * does not begin, `onlyLooks`, none is taken before they choose it. */
export function useCatchUpPaces(
  { settings, summary, saveSettings, load }: ReturnType<typeof useStudy>,
  { onlyLooks = false } = {},
) {
  const account = userStore();
  /** They stay for who comes back to the page. */
  const shared = useState<{ reader: string | null; choices: CatchUpChoice[] } | null>('nd-study-paces', () => null);
  const paces = computed(() => (shared.value?.reader === account.userId ? shared.value.choices : []));
  const busy = ref(false);
  /** The first one is on its way, with its numbers. */
  const isFirst = ref(false);
  /** No pace could be set, so everything shows. */
  const isAsItIs = ref(false);

  const isPiled = computed(
    () => summary.value !== null && settings.value !== null && offersCatchUp(summary.value, settings.value),
  );
  const hasPaces = computed(() => Boolean(settings.value?.options.catchUp ?? summary.value?.behind));

  /** So many cards a day until they catch up, or everything at once. */
  async function take(perDay: number | null): Promise<boolean> {
    if (!summary.value) return false;
    const { day } = summary.value;
    busy.value = true;
    const saved = await saveSettings({
      options: perDay === null ? { catchUp: null, everything: day } : { catchUp: { perDay, since: day } },
    });
    if (saved) await load();
    busy.value = false;
    return Boolean(saved);
  }

  watch(
    hasPaces,
    async (has, _, onCleanup) => {
      let isOver = false;
      onCleanup(() => {
        isOver = true;
      });
      isAsItIs.value = false;
      if (!has) {
        shared.value = null;
        return;
      }
      try {
        const reader = account.userId;
        const { choices } = await workloadApi.catchUp();
        if (isOver) return;
        shared.value = { reader, choices };
      } catch (error) {
        handleApiError('study:catch-up-failed', error, { toastKey: false });
      }
      if (isOver) return;
      // The first is what they did on a usual day.
      const usual = paces.value[0];
      if (!isPiled.value || onlyLooks) return;
      isFirst.value = true;
      isAsItIs.value = !(usual && (await take(usual.perDay)));
      isFirst.value = false;
    },
    { immediate: true },
  );

  return {
    paces,
    busy,
    /** The total would only scare: nothing shows until there is a pace. */
    isSettling: computed(() => isFirst.value || (isPiled.value && !isAsItIs.value)),
    async choose(perDay: number | null) {
      if (await take(perDay)) posthog.capture('study_catch_up_chosen', { per_day: perDay });
    },
  };
}
