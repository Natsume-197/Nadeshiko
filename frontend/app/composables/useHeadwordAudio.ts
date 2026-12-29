import { ref, onBeforeUnmount } from 'vue';
import { posthog } from '~/utils/posthogClient';

/**
 * Reuse one Audio element per card across pronunciation clips rather than leaking an element
 * per lookup.
 */
export function useHeadwordAudio(source: 'word-card' | 'word-entry' | 'study' = 'word-card') {
  /** The clip playing right now, by URL, so that only the button that started it
   *  lights up. A word read two ways has a button per accent, and a plain boolean
   *  lit both of them over a recording of one. */
  const playingUrl = ref('');
  let headAudio: HTMLAudioElement | null = null;

  /** Stop whatever is playing and forget it was. The clip belongs to the word on
   *  the card, so it must not outlive it: leaving it to finish would light up the
   *  play button on the NEXT word the reader opens, over a recording of the last
   *  one. */
  const stopHeadword = () => {
    headAudio?.pause();
    playingUrl.value = '';
  };

  const playHeadword = (src: string, speed = 1) => {
    if (!src) return;
    posthog.capture('pitch_audio_played', { source });
    sayHeadword(src, speed);
  };

  function element(): HTMLAudioElement {
    if (headAudio) return headAudio;
    headAudio = new Audio();
    headAudio.addEventListener('ended', () => {
      playingUrl.value = '';
    });
    headAudio.addEventListener('error', () => {
      playingUrl.value = '';
    });
    return headAudio;
  }

  /** Within a tap, so that a word may sound by itself once it is known: an iPhone only lets an element that a tap has
   *  touched. */
  const allowSound = () => {
    if (!headAudio) element().load();
  };

  /** Without anybody having pressed its button. */
  const sayHeadword = (src: string, speed = 1) => {
    // Assigning `src` on an element that is already playing replaces the clip,
    // which is what re-clicking should do anyway.
    const audio = element();
    if (audio.src !== new URL(src, window.location.href).href) audio.src = src;
    // Another clip brings back the normal speed.
    audio.playbackRate = speed;
    audio.currentTime = 0;
    playingUrl.value = src;
    // A clip the CDN has lost, or a browser that declines to play, must not leave
    // the button stuck mid-play. Only if this clip is still the one playing,
    // though: switching accents mid-clip rejects the FIRST play() with an abort,
    // and clearing on that would darken the button of the clip that just started.
    audio.play().catch(() => {
      if (playingUrl.value === src) playingUrl.value = '';
    });
  };

  onBeforeUnmount(() => {
    stopHeadword();
    headAudio = null;
  });

  return { playingUrl, playHeadword, sayHeadword, stopHeadword, allowSound };
}
