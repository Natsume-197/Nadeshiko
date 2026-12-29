import type { DayAhead } from '@brigadasos/nadeshiko-shared/studyPace';
import { workOut } from '~/utils/studyAhead/day';

function startWorker(): Worker | null {
  try {
    return new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
}

/** Works out days to come in a worker, one at a time. Where there is none, or it does not start, the page does it itself
 * with a rest before each one. */
export function startAway() {
  let worker = startWorker();
  let rest: ReturnType<typeof setTimeout> | undefined;
  const close = () => {
    worker?.terminate();
    worker = null;
    clearTimeout(rest);
  };
  return {
    workOut: (asked: string) =>
      new Promise<DayAhead>((resolve) => {
        const workHere = () => {
          close();
          rest = setTimeout(() => resolve(workOut(asked)));
        };
        if (!worker) return workHere();
        worker.onmessage = ({ data }: MessageEvent<DayAhead>) => resolve(data);
        worker.onerror = workHere;
        worker.postMessage(asked);
      }),
    close,
  };
}
