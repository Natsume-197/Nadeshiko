// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { scene, studyCard } from '../../test/study-fixtures';
import { useSceneAudio } from './useSceneAudio';

vi.mock('~/stores/player', () => ({ usePlayerStore: () => ({ volume: 0.4, playbackRate: 0.75 }) }));

/** An audio element that says what it was asked to do. */
class FakeAudio extends EventTarget {
  static made: FakeAudio[] = [];
  /** Nothing sounds yet while the file is on its way. */
  static slow = false;
  /** Loads the file again whenever it is set, also to the same address, as a browser does. */
  loads: string[] = [];
  error: { code: number } | null = null;
  preload = '';
  volume = 1;
  playbackRate = 1;
  currentTime = 9;
  plays = 0;
  constructor() {
    super();
    FakeAudio.made.push(this);
  }
  get src() {
    return this.loads.at(-1) ?? '';
  }
  set src(url: string) {
    this.loads.push(url);
    this.error = null;
  }
  fail() {
    this.error = { code: 2 };
    this.dispatchEvent(new Event('error'));
  }
  play() {
    this.plays += 1;
    if (!FakeAudio.slow) this.dispatchEvent(new Event('playing'));
    return Promise.reject(new Error('NotAllowedError'));
  }
  pause() {
    this.dispatchEvent(new Event('pause'));
  }
}

let sound: ReturnType<typeof useSceneAudio>;
let page: ReturnType<typeof mount>;
beforeEach(() => {
  FakeAudio.made = [];
  FakeAudio.slow = false;
  vi.stubGlobal('Audio', FakeAudio);
  page = mount({ setup: () => void (sound = useSceneAudio()), template: '<p />' });
});

describe('play', () => {
  test('uses the reader’s own volume and speed, from the start', () => {
    sound.play('https://cdn.test/a.mp3');
    expect(FakeAudio.made[0]).toMatchObject({
      src: 'https://cdn.test/a.mp3',
      volume: 0.4,
      playbackRate: 0.75,
      currentTime: 0,
    });
    expect(sound.playing.value).toBe(true);
    sound.stop();
    expect(sound.playing.value).toBe(false);
  });

  test('goes as slow as the reader wants all of it, or slower still when asked', () => {
    let usual = 0.75;
    mount({ setup: () => void (sound = useSceneAudio(() => usual)), template: '<p />' });
    const speedOf = (...asked: Parameters<typeof sound.play>) => {
      sound.play(...asked);
      return FakeAudio.made[0]?.playbackRate;
    };
    const url = 'https://cdn.test/a.mp3';
    // On top of the 0.75 of the site's player.
    expect([speedOf(url), speedOf(url, 0.6), speedOf([url, url])]).toEqual([0.5625, 0.75 * 0.6, 0.5625]);
    usual = 1;
    expect([speedOf(url), speedOf(url, 0.75)]).toEqual([0.75, 0.5625]);
  });

  test('one of the reader’s own cards, which is on this site, is loaded once', () => {
    sound.play('/d/own.v1.pass/sound-1.mp3');
    sound.play('/d/own.v1.pass/sound-1.mp3');
    expect(FakeAudio.made[0]?.loads).toEqual([`${window.location.origin}/d/own.v1.pass/sound-1.mp3`]);
    expect(FakeAudio.made[0]?.plays).toBe(2);
  });

  test('every scene goes through the same element: a phone allows no other to play by itself', () => {
    sound.play('https://cdn.test/a.mp3');
    sound.play('https://cdn.test/b.mp3');
    sound.play('');
    expect(FakeAudio.made).toHaveLength(1);
    expect(FakeAudio.made[0]).toMatchObject({ src: 'https://cdn.test/b.mp3', plays: 2 });
  });
});

test('several sounds go one after another, past one that is missing, until something stops them', () => {
  sound.play([
    'https://cdn.test/a.mp3',
    'https://cdn.test/gone.mp3',
    'https://cdn.test/b.mp3',
    'https://cdn.test/c.mp3',
  ]);
  const [element] = FakeAudio.made as [FakeAudio];
  element.dispatchEvent(new Event('ended'));
  element.fail();
  expect(element.loads.map((url) => url.at(-5))).toEqual(['a', 'e', 'b']);
  expect(sound.failed.value).toBe(false);
  sound.stop();
  element.dispatchEvent(new Event('ended'));
  expect(element.loads).toHaveLength(3);
});

describe('with the answer', () => {
  const [word, scene] = ['https://cdn.test/word.mp3', 'https://cdn.test/scene.mp3'];
  const loaded = () => FakeAudio.made[0]?.loads;

  test('what sounded already goes on, and the rest comes after it', () => {
    sound.play(word);
    sound.goOnWith([word, scene]);
    expect([FakeAudio.made[0]?.plays, loaded()]).toEqual([1, [word]]);
    FakeAudio.made[0]?.dispatchEvent(new Event('ended'));
    expect(loaded()).toEqual([word, scene]);
  });

  test('it starts whatever is not sounding, and another sound takes the place of the first', () => {
    sound.play(word);
    FakeAudio.made[0]?.dispatchEvent(new Event('ended'));
    sound.goOnWith([word]);
    expect(FakeAudio.made[0]?.plays).toBe(2);
    sound.goOnWith([scene]);
    expect([sound.sounding.value, loaded()]).toEqual([scene, [word, scene]]);
    // Nothing to add leaves it be.
    sound.goOnWith([]);
    expect(sound.playing.value).toBe(true);
  });
});

test('a scene that is still on its way is not taken for the one that sounded before it', () => {
  sound.play('https://cdn.test/a.mp3');
  FakeAudio.slow = true;
  // A browser says nothing of the end of a sound that another replaces.
  sound.play('https://cdn.test/b.mp3');
  expect(sound.playing.value).toBe(false);
});

test('a scene that could not be loaded says so, and is loaded again the next time it is asked for', () => {
  sound.play('https://cdn.test/a.mp3');
  sound.play('https://cdn.test/a.mp3');
  const [element] = FakeAudio.made as [FakeAudio];
  expect(element.loads).toEqual(['https://cdn.test/a.mp3']);
  element.fail();
  expect([sound.failed.value, sound.playing.value]).toEqual([true, false]);

  sound.play('https://cdn.test/a.mp3');
  expect(element.loads).toEqual(['https://cdn.test/a.mp3', 'https://cdn.test/a.mp3']);
  expect([sound.failed.value, sound.playing.value]).toEqual([false, true]);
});

test('the next cards’ sound is ready ahead, once each, and leaving the page stops what plays', () => {
  const [a, b] = [studyCard('a', { scene: scene('a') }), studyCard('b', { scene: scene('b') })];
  const scenes = { pictures: true, words: false };
  sound.preload([a], scenes);
  sound.preload([a, b], scenes);
  sound.preload([studyCard('none', { scene: null })], scenes);
  expect(FakeAudio.made.map((clip) => clip.src)).toEqual(['https://cdn.test/a.mp3', 'https://cdn.test/b.mp3']);

  sound.play('https://cdn.test/a.mp3');
  page.unmount();
  expect(sound.playing.value).toBe(false);
});

test('the words are ready too for whoever hears them, each one once', () => {
  sound.preload([studyCard('a', { scene: scene('a') }), studyCard('b', { scene: null })], {
    pictures: false,
    words: true,
  });
  expect(FakeAudio.made.map((clip) => clip.src)).toEqual([
    'https://cdn.test/pitch/taberu-2.opus',
    'https://cdn.test/a.mp3',
  ]);
});
