import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import type { TitleInsights } from '~~/server/api/media/insights/[publicId].get';

// All plots for one title share a request and a cancellation boundary.
export function useTitleInsights(props: { publicId: string; profileKey?: string }) {
  const data = shallowRef<TitleInsights>();
  const failed = ref(false);
  const retry = ref(0);
  const path = computed(() =>
    props.profileKey
      ? `/v1/search/comprehension/media/${props.publicId}/insights`
      : `/api/media/insights/${props.publicId}`,
  );
  const mounted = ref(false);
  onMounted(() => {
    mounted.value = true;
  });
  watch(
    [mounted, path, () => props.profileKey, retry],
    async (_, __, cleanup) => {
      if (!mounted.value) return;
      data.value = undefined;
      failed.value = false;
      const controller = new AbortController();
      cleanup(() => controller.abort());
      try {
        const result = await $fetch<TitleInsights>(path.value, {
          method: props.profileKey ? 'POST' : 'GET',
          signal: controller.signal,
          retry: 0,
          timeout: 35000,
        });
        if (!controller.signal.aborted) data.value = result;
      } catch {
        if (!controller.signal.aborted) failed.value = true;
      }
    },
    { immediate: true },
  );

  return { data, failed, retry };
}
