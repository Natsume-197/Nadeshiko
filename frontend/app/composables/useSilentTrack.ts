import { encodeWAV } from '~/utils/media';

/** Over five: Chrome leaves shorter sounds out of the lock screen and the headphones' buttons. */
const SECONDS = 10;
const SAMPLE_RATE = 8000;

function silence(): HTMLAudioElement {
  const { buffer } = encodeWAV(new Float32Array(SECONDS * SAMPLE_RATE), 1, SAMPLE_RATE);
  const track = new Audio(URL.createObjectURL(new Blob([buffer as ArrayBuffer], { type: 'audio/wav' })));
  track.loop = true;
  return track;
}

/**
 * Plays silence while `isOn`, under a list of clips of a few seconds. It is what gives such a list controls outside the
 * page, and what keeps a phone with its screen off from putting the page to sleep in the pauses. In a pause it is also
 * the only thing there for the phone to stop, when the headphones come off or somebody calls: `onStopped`.
 */
export function useSilentTrack(isOn: () => boolean, onStopped: () => void) {
  let track: HTMLAudioElement | undefined;
  const play = (on: boolean) => {
    if (!on) return track?.pause();
    if (!track) {
      const made = silence();
      // Its event comes a moment after the pause, and by then it may be playing again.
      made.addEventListener('pause', () => made.paused && isOn() && onStopped());
      track = made;
    }
    track.play().catch(() => {});
  };
  // Not on the next tick: an iPhone lets a sound begin only within the tap itself.
  watch(isOn, play, { flush: 'sync' });
  onBeforeUnmount(() => play(false));
}
