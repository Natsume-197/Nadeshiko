import type { DayAhead } from '@brigadasos/nadeshiko-shared/studyPace';
import { startAway } from '~/utils/studyAhead/away';

/** Some days to come, each one under its key with what it was worked out from. They come one after another, and one that
 * is asked again with something else stays as it was until then. */
export function useDaysAhead(asked: () => ReadonlyMap<number, string>) {
  const days = shallowReactive(new Map<number, { asked: string; day: DayAhead }>());
  const { workOut, close } = startAway();
  onScopeDispose(close);

  const next = () => [...asked()].find(([key, text]) => days.get(key)?.asked !== text);
  let isWorking = false;
  async function work(): Promise<void> {
    // What is asked meanwhile is seen after each day.
    if (isWorking) return;
    isWorking = true;
    for (let one = next(); one; one = next()) {
      const [key, text] = one;
      days.set(key, { asked: text, day: await workOut(text) });
    }
    isWorking = false;
  }
  watch(asked, work, { immediate: true });
  return days;
}
