import { useLocalStorage } from '@vueuse/core';

/** Which decks of the start page show their sources, on this device. Until somebody opens or closes one, the first. */
export function useOpenDecks(decks: () => readonly number[]) {
  const open = useLocalStorage<number[] | null>('nd-study-open', null, {
    writeDefaults: false,
    serializer: { read: (raw) => JSON.parse(raw), write: (value) => JSON.stringify(value) },
  });
  const shown = computed(() => open.value ?? decks().slice(0, 1));
  return {
    isOpen: (id: number) => shown.value.includes(id),
    toggle(id: number) {
      open.value = shown.value.includes(id) ? shown.value.filter((one) => one !== id) : [...shown.value, id];
    },
    /** Opens it with the others that are open, or closing them. */
    show(id: number, isAlone = false) {
      open.value = isAlone ? [id] : [...new Set([...shown.value, id])];
    },
  };
}
