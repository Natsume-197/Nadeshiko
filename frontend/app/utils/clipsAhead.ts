import { fetchAudioSegment } from '~/utils/media';

/** Clips brought whole before their turn, for a list that has to go on through a tunnel. */

/** Enough to stay far ahead of the ear, and few enough to leave room for the clip that plays. */
const AT_ONCE = 4;

/** The copy at hand of each clip, by its address. */
const clips = new Map<string, string>();
/** Grows with each list: what was on its way for another one stops. */
let list = 0;

/** Where to play a clip from. */
export const clipUrl = (source: string): string => clips.get(source) ?? source;

export const whenOnline = () =>
  new Promise<void>((resolve) => {
    if (navigator.onLine === false) window.addEventListener('online', () => resolve(), { once: true });
    else resolve();
  });

/** Brings these clips, in this order, and lets go of any other. */
export async function bringClips(sources: readonly string[]): Promise<void> {
  const mine = ++list;
  const wanted = new Set(sources);
  for (const [source, url] of clips) {
    if (wanted.has(source)) continue;
    URL.revokeObjectURL(url);
    clips.delete(source);
  }
  const left = [...wanted].filter((source) => !clips.has(source));
  const bring = async () => {
    for (let source = left.shift(); source && mine === list; source = left.shift()) {
      try {
        const { response } = await fetchAudioSegment(source);
        const clip = await response.blob();
        if (mine === list) clips.set(source, URL.createObjectURL(clip));
      } catch {
        // With a connection there is nothing to wait for: the player tries its address when its turn comes.
        if (navigator.onLine !== false) continue;
        left.unshift(source);
        await whenOnline();
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, bring));
}

export const dropClips = () => void bringClips([]);
