import type { Ref } from 'vue';

/**
 * A demo that plays by itself while it is on the screen, one step at a time, until the reader touches it: then `stop` it
 * for good. It never plays with reduced motion.
 */
export function useDemoLoop(box: Readonly<Ref<HTMLElement | null>>, step: () => void, everyMs: number) {
  const { prefersReducedMotion } = useMotionPreference();
  let timer: ReturnType<typeof setInterval> | undefined;
  let observer: IntersectionObserver | null = null;

  function stop() {
    observer?.disconnect();
    clearInterval(timer);
  }

  onMounted(() => {
    if (prefersReducedMotion() || !box.value || typeof IntersectionObserver === 'undefined') return;
    observer = new IntersectionObserver(
      (entries) => {
        clearInterval(timer);
        if (entries.at(-1)?.isIntersecting) timer = setInterval(step, everyMs);
      },
      { threshold: 0.4 },
    );
    observer.observe(box.value);
  });
  onBeforeUnmount(stop);

  return { stop };
}
