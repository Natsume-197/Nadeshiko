import { usePlayerStore } from '~/stores/player';
import { sceneSound, shownScene, type StudyCard, wordSound } from '~/utils/study';

/** A phone has some forty players for a whole page. */
const MAX_AHEAD = 30;

/**
 * The sound of study cards. One element for the whole session: a phone only lets an element play by itself after a
 * tap has made that same element play once. `usual` is how fast the reader wants all of it.
 */
export function useSceneAudio(usual: () => number = () => 1) {
  const player = usePlayerStore();
  const playing = ref(false);
  /** The one asked for last, as it was asked for. */
  const sounding = ref<string | null>(null);
  /** How long the one that sounds takes, in seconds. */
  const seconds = ref(0);
  /** The scene asked for last could not be loaded. */
  const failed = ref(false);
  let audio: HTMLAudioElement | null = null;
  /** What sounds after this one. */
  let queue: readonly string[] = [];
  const ahead = new Map<string, HTMLAudioElement>();

  function element(): HTMLAudioElement {
    if (!audio) {
      audio = new Audio();
      audio.preload = 'auto';
      audio.addEventListener('playing', () => {
        playing.value = true;
        seconds.value = audio?.duration ? audio.duration / audio.playbackRate : 0;
      });
      for (const event of ['pause', 'ended', 'error']) {
        audio.addEventListener(event, () => {
          playing.value = false;
          failed.value = event === 'error';
          if (event !== 'pause') play(queue);
        });
      }
    }
    return audio;
  }

  /** One sound, or several in a row. `speed` is for this time only, when it is slower than the usual one. Both go on top
   * of the one of the site's player. */
  function play(sound: string | readonly string[] | null | undefined, speed = 1) {
    const [address, ...rest] = typeof sound === 'string' ? [sound] : (sound ?? []);
    if (!address) return;
    // Those of the reader's own cards are on this site, and the element says them whole.
    const url = new URL(address, window.location.href).href;
    queue = rest;
    sounding.value = address;
    const el = element();
    failed.value = false;
    // After a failure it only tries again once the address is set again.
    if (el.src !== url || el.error) {
      el.src = url;
      // The browser says nothing of the end of the one it replaces.
      playing.value = false;
    }
    // Setting a source resets the speed, so both go on every play.
    el.volume = player.volume;
    el.playbackRate = player.playbackRate * Math.min(speed, usual());
    el.currentTime = 0;
    // A refused or replaced play is not an error here: the button stays, ready to be pressed.
    el.play().catch(() => {});
  }

  /** The same, without starting again the one that sounds already: these come after it. */
  function goOnWith(sounds: readonly string[]) {
    if (playing.value && sounds[0] === sounding.value) queue = sounds.slice(1);
    else play(sounds);
  }

  function stop() {
    queue = [];
    audio?.pause();
  }

  /** Has the sounds of the next cards ready before they show, and their pictures unless somebody else draws them.
   * `others` are the sounds of cards that are not ours. */
  function preload(
    cards: readonly StudyCard[],
    { pictures, words, others = [] }: { pictures: boolean; words: boolean; others?: readonly string[] },
  ) {
    for (const picture of pictures ? cards.map((card) => shownScene(card)?.picture) : [])
      if (picture) new Image().src = picture;
    const sounds = cards.flatMap(
      (card) => [words && wordSound(card), sceneSound(card)].filter((url) => !!url) as string[],
    );
    const wanted = new Set([...sounds, ...others].slice(0, MAX_AHEAD));
    for (const url of ahead.keys()) if (!wanted.has(url)) ahead.delete(url);
    for (const url of wanted) {
      if (ahead.has(url)) continue;
      const clip = new Audio();
      clip.preload = 'auto';
      clip.src = url;
      ahead.set(url, clip);
    }
  }

  onBeforeUnmount(() => {
    stop();
    audio = null;
    ahead.clear();
  });

  return { playing, sounding, seconds, failed, play, goOnWith, stop, preload };
}
