/**
 * The seconds that something may stay on the screen before it goes on by itself. They stand still while the page is not
 * seen and while the reader is held by something else.
 */
export function useAnswerTimer(state: {
  /** 0 leaves it to the reader. */
  seconds: () => number;
  /** What is on the screen; null for nothing that has a time. Another one has its whole time. */
  front: () => string | null;
  held: () => boolean;
  done: () => void;
}) {
  const hidden = ref(false);
  const look = () => {
    hidden.value = document.hidden;
  };
  onMounted(() => {
    look();
    document.addEventListener('visibilitychange', look);
  });

  const front = computed(() => (state.seconds() > 0 ? state.front() : null));
  const running = computed(() => front.value !== null && !hidden.value && !state.held());
  let left = 0;
  let since = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function stop() {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    left -= Date.now() - since;
  }
  watch(
    [front, running],
    ([shown, runs], [before]) => {
      stop();
      if (shown !== before) left = state.seconds() * 1000;
      if (!runs) return;
      since = Date.now();
      timer = setTimeout(() => {
        timer = undefined;
        state.done();
      }, left);
    },
    { immediate: true },
  );
  onBeforeUnmount(() => {
    stop();
    document.removeEventListener('visibilitychange', look);
  });

  return { front, running };
}
