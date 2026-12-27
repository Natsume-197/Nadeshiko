import { isMobileBrowser } from '~/utils/ankiAddress';

/** AnkiConnect only answers on the computer it is on. */
export function useCanAskAnki() {
  const canAsk = ref(false);
  onMounted(() => {
    canAsk.value = !isMobileBrowser(navigator.userAgent);
  });
  return canAsk;
}
