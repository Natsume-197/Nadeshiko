/** Choosing a file, or dropping it. `take` hears of the file there is. */
export function useFilePick(take: (file: File) => void) {
  const over = ref(false);
  function pick(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    // The same file again is a change too.
    input.value = '';
    if (file) take(file);
  }
  function drop(event: DragEvent) {
    over.value = false;
    const file = event.dataTransfer?.files[0];
    if (file) take(file);
  }
  return { over, pick, drop };
}
