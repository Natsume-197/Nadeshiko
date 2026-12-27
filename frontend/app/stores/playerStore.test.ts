import { describe, test, expect, beforeEach, vi } from 'vitest';
import { ref } from 'vue';

/**
 * Drive store actions beyond the pure helpers: distinguish repeats from new plays, rebuild
 * stale expansion audio, and keep unplayable videos out of the repeat loop.
 */
const posthog = { capture: vi.fn() };

/** The YouTube iframe controller, which the store reaches for by name. */
const yt = {
  activeSegmentId: ref<string | null>(null),
  clipProgress: ref(0),
  hostId: ref('yt-host'),
  preload: vi.fn(),
  play: vi.fn(),
  resume: vi.fn(),
  pause: vi.fn(),
  restart: vi.fn(),
  retimeClip: vi.fn(),
  seekToClipFraction: vi.fn(),
  setVolume: vi.fn(),
  setPlaybackRate: vi.fn(),
  stop: vi.fn(),
};
vi.mock('~/composables/useYoutubeSegmentPlayer', () => ({ useYoutubeSegmentPlayer: () => yt }));

vi.stubGlobal('usePostHog', () => posthog);
vi.stubGlobal('useYoutubeSegmentPlayer', () => yt);
vi.stubGlobal('useSignupNudge', () => ({ recordPlay: vi.fn() }));
// A signed-out reader: `trackPlay` records activity only for a signed-in one,
// and that path has its own coverage in the auth store's tests.
vi.stubGlobal('userStore', () => ({ isLoggedIn: false }));
vi.stubGlobal('useNadeshikoSdk', () => ({ trackUserActivity: vi.fn().mockResolvedValue({}) }));

import { isPlaylistPrefix, PLAYABLE_WAIT_MS, usePlayerStore } from './player';

/** A media-backed result: an ordinary audio clip. */
function audioResult(n: number, overrides: Record<string, unknown> = {}) {
  return {
    media: { publicId: `media-${n}`, nameRomaji: `Show ${n}`, category: 'ANIME' },
    segment: {
      publicId: `seg-${n}`,
      startTimeMs: n * 1000,
      endTimeMs: n * 1000 + 900,
      urls: { audioUrl: `https://cdn.test/seg-${n}.mp3` },
    },
    blobAudio: null as unknown,
    blobAudioUrl: null as string | null,
    expandedWindow: null as { startMs: number; endMs: number } | null,
    ...overrides,
  };
}

/** A YouTube result: played through the iframe, not through an element. */
function youtubeResult(n: number, overrides: Record<string, unknown> = {}) {
  return {
    media: { publicId: `media-${n}`, nameRomaji: `Channel ${n}`, category: 'YOUTUBE' },
    segment: {
      publicId: `seg-${n}`,
      externalVideoId: `vid-${n}`,
      startTimeMs: n * 1000,
      endTimeMs: n * 1000 + 900,
      urls: { audioUrl: `https://cdn.test/seg-${n}.mp3` },
    },
    blobAudio: null as unknown,
    blobAudioUrl: null as string | null,
    expandedWindow: null as { startMs: number; endMs: number } | null,
    ...overrides,
  };
}

/** HAVE_ENOUGH_DATA selects ordinary playback; cold-buffer iOS priming is tested separately. */
function fakeAudio(src = 'https://cdn.test/seg-1.mp3') {
  return {
    src,
    volume: 1,
    playbackRate: 1,
    preservesPitch: false,
    currentTime: 0,
    paused: true,
    readyState: 4,
    onended: null as unknown,
    play: vi.fn().mockResolvedValue(undefined),
    pause: vi.fn(),
    load: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
}

/** The store's state is typed against the real `SearchResult`/`HTMLAudioElement`. */
const asResult = (r: unknown) => r as never;
const asAudio = (a: unknown) => a as never;

/**
 * `trackPlay` runs from the `play()` promise's `then`, so an assertion on the
 * event has to let the microtask queue drain first.
 */
async function settle() {
  await Promise.resolve();
  await Promise.resolve();
}

/** The properties of the last `segment_played` event. */
function lastPlayed() {
  return posthog.capture.mock.calls.filter(([name]) => name === 'segment_played').at(-1)?.[1];
}

beforeEach(() => {
  vi.clearAllMocks();
  yt.activeSegmentId.value = null;
});

describe('currentResult', () => {
  test('is null before anything is queued', () => {
    expect(usePlayerStore().currentResult).toBeNull();
  });

  test('is the result at the current index', () => {
    const store = usePlayerStore();
    store.playlist = [audioResult(1), audioResult(2)].map(asResult);
    store.currentIndex = 1;

    expect(store.currentResult?.segment.publicId).toBe('seg-2');
  });

  test('is null for an index the playlist does not reach', () => {
    // A playlist replaced by a shorter one while the player was open.
    const store = usePlayerStore();
    store.playlist = [audioResult(1)].map(asResult);
    store.currentIndex = 5;

    expect(store.currentResult).toBeNull();
  });
});

describe('isCurrentAudioStale', () => {
  test('is false when nothing is playing', () => {
    expect(usePlayerStore().isCurrentAudioStale).toBe(false);
  });

  test('is false when the element matches the result', () => {
    const store = usePlayerStore();
    store.playlist = [audioResult(1)].map(asResult);
    store.currentIndex = 0;
    store.currentAudio = asAudio(fakeAudio());
    store.currentSource = 'https://cdn.test/seg-1.mp3';

    expect(store.isCurrentAudioStale).toBe(false);
  });

  test('is TRUE once the result has been expanded underneath it', () => {
    // Resuming here replays the pre-expansion clip: the reader expands a
    // segment, presses play, and hears the sentence they already had.
    const store = usePlayerStore();
    const result = audioResult(1);
    store.playlist = [result].map(asResult);
    store.currentIndex = 0;
    store.currentAudio = asAudio(fakeAudio());
    store.currentSource = 'https://cdn.test/seg-1.mp3';

    result.blobAudioUrl = 'blob:expanded';

    expect(store.isCurrentAudioStale).toBe(true);
  });
});

describe('handleEnded', () => {
  test('replays the same clip under repeat', () => {
    const store = usePlayerStore();
    store.playlist = [audioResult(1), audioResult(2)].map(asResult);
    store.currentIndex = 0;
    store.repeat = true;

    store.handleEnded();

    expect(store.currentIndex).toBe(0);
  });

  test('marks a repeat as a repeat, so it is not counted as a sentence reached', async () => {
    // A looped clip billed a play every few seconds, inflating every per-play
    // rate read off this event.
    const store = usePlayerStore();
    store.playlist = [audioResult(1)].map(asResult);
    store.currentIndex = 0;
    store.repeat = true;

    store.handleEnded();
    await settle();

    expect(lastPlayed()).toMatchObject({ is_repeat: true });
  });

  test('moves on under autoplay', () => {
    const store = usePlayerStore();
    store.playlist = [audioResult(1), audioResult(2)].map(asResult);
    store.currentIndex = 0;
    store.autoplay = true;

    store.handleEnded();

    expect(store.currentIndex).toBe(1);
  });

  test('repeat wins over autoplay', () => {
    const store = usePlayerStore();
    store.playlist = [audioResult(1), audioResult(2)].map(asResult);
    store.currentIndex = 0;
    store.repeat = true;
    store.autoplay = true;

    store.handleEnded();

    expect(store.currentIndex).toBe(0);
  });

  test('just stops when neither is on', () => {
    const store = usePlayerStore();
    store.playlist = [audioResult(1), audioResult(2)].map(asResult);
    store.currentIndex = 0;
    store.isPlaying = true;

    store.handleEnded();

    expect(store.isPlaying).toBe(false);
    expect(store.currentIndex).toBe(0);
  });
});

describe('handleClipUnplayable', () => {
  test('does NOT replay under repeat, however the flag is set', () => {
    // Routed through `handleEnded` it would fail, repeat and fail again as fast
    // as the iframe could report it.
    const store = usePlayerStore();
    store.playlist = [youtubeResult(1)].map(asResult);
    store.currentIndex = 0;
    store.repeat = true;
    store.isPlaying = true;

    store.handleClipUnplayable();

    expect(store.isPlaying).toBe(false);
    expect(yt.play).not.toHaveBeenCalled();
  });

  test('still skips past it under autoplay, which is what a mining run wants', () => {
    const store = usePlayerStore();
    store.playlist = [youtubeResult(1), audioResult(2)].map(asResult);
    store.currentIndex = 0;
    store.autoplay = true;

    store.handleClipUnplayable();

    expect(store.currentIndex).toBe(1);
  });
});

describe('navigation', () => {
  function queued(count: number, at = 0) {
    const store = usePlayerStore();
    store.playlist = Array.from({ length: count }, (_, i) => asResult(audioResult(i + 1)));
    store.currentIndex = at;
    return store;
  }

  test('next advances', () => {
    const store = queued(3);

    store.next();

    expect(store.currentIndex).toBe(1);
  });

  test('next stops at the end rather than wrapping', () => {
    // Wrapping would make an autoplay run loop the page forever.
    const store = queued(2, 1);
    store.isPlaying = true;

    store.next();

    expect(store.currentIndex).toBe(1);
    expect(store.isPlaying).toBe(false);
  });

  test('prev goes back', () => {
    const store = queued(3, 2);

    store.prev();

    expect(store.currentIndex).toBe(1);
  });

  test('prev stops at the start', () => {
    const store = queued(3, 0);

    store.prev();

    expect(store.currentIndex).toBe(0);
  });

  test('records which way the reader moved, and where in the list, on the play itself', async () => {
    // `segment_navigated` used to say this as a second event; one per play keeps
    // PostHog inside its free allowance.
    const store = queued(3);

    store.next();
    await settle();

    expect(lastPlayed()).toMatchObject({ trigger: 'next', playlist_position: 1, playlist_size: 3 });
    expect(posthog.capture.mock.calls.filter(([n]) => n === 'segment_navigated')).toHaveLength(0);
  });

  test('prev is recorded as prev', async () => {
    const store = queued(3, 2);

    store.prev();
    await settle();

    expect(lastPlayed()).toMatchObject({ trigger: 'prev', playlist_position: 1 });
  });

  test('a clip reached by autoplay says so', async () => {
    const store = queued(3);
    store.autoplay = true;

    store.handleEnded();
    await settle();

    expect(lastPlayed()).toMatchObject({ trigger: 'autoplay', is_autoplay: true });
  });

  test('records nothing when there was nowhere to go', () => {
    const store = queued(1, 0);
    posthog.capture.mockClear();

    store.next();

    expect(posthog.capture).not.toHaveBeenCalled();
  });
});

describe('playback settings', () => {
  test('clamps a volume outside the range', () => {
    const store = usePlayerStore();

    store.setVolume(2);
    expect(store.volume).toBe(1);

    store.setVolume(-1);
    expect(store.volume).toBe(0);
  });

  test('snaps a playback rate to one the UI offers', () => {
    const store = usePlayerStore();

    store.setPlaybackRate(99);

    expect(store.playbackRate).toBeLessThanOrEqual(2);
  });

  test('pushes the settings onto whatever is playing', () => {
    // They live on the element, not on the source: a fresh `Audio` per clip
    // means an unstamped one silently reverts to 1x at full volume, which in a
    // mining run is every few seconds.
    const store = usePlayerStore();
    const audio = fakeAudio();
    store.currentAudio = asAudio(audio);

    store.setVolume(0.3);

    expect(audio.volume).toBe(0.3);
  });

  test('stamping keeps the pitch, so a slowed line is not transposed', () => {
    // 0.5x without this is an octave down, which is useless for hearing how a
    // word is actually pronounced.
    const store = usePlayerStore();
    const audio = fakeAudio();

    store.stampPlaybackSettings(asAudio(audio));

    expect(audio.preservesPitch).toBe(true);
  });

  test('pushes the settings to the iframe for a YouTube clip', () => {
    const store = usePlayerStore();
    store.playlist = [youtubeResult(1)].map(asResult);
    store.currentIndex = 0;

    store.setPlaybackRate(1.5);

    expect(yt.setPlaybackRate).toHaveBeenCalledWith(1.5);
    expect(yt.setVolume).toHaveBeenCalled();
  });

  test('reports where the slider was let go, not every step of the drag', () => {
    // `setVolume` fires on every step; this is bound to `change` instead, so
    // one adjustment is one event.
    const store = usePlayerStore();
    store.setVolume(0.42);
    posthog.capture.mockClear();

    store.trackVolumeChange();

    expect(posthog.capture).toHaveBeenCalledWith('player_volume_changed', { volume: 42 });
  });

  test('reports a rate change', () => {
    usePlayerStore().setPlaybackRate(1.5);

    expect(posthog.capture).toHaveBeenCalledWith('playback_rate_changed', { rate: 1.5 });
  });
});

describe('toggles', () => {
  test.each([
    ['autoplay', 'toggleAutoplay', 'autoplay_toggled'],
    ['isImmersive', 'toggleImmersive', 'immersive_mode_toggled'],
  ] as const)('%s flips and is reported', (flag, action, event) => {
    const store = usePlayerStore();

    (store[action] as () => void)();

    expect(store[flag]).toBe(true);
    expect(posthog.capture).toHaveBeenCalledWith(event, { enabled: true });
  });

  test('repeat flips without an event, because nothing reads one', () => {
    const store = usePlayerStore();
    posthog.capture.mockClear();

    store.toggleRepeat();

    expect(store.repeat).toBe(true);
    expect(posthog.capture).not.toHaveBeenCalled();
  });

  test('toggling twice returns to where it started', () => {
    const store = usePlayerStore();

    store.toggleAutoplay();
    store.toggleAutoplay();

    expect(store.autoplay).toBe(false);
  });
});

describe('releaseAudio', () => {
  test('stops the element and lets go of it', () => {
    const store = usePlayerStore();
    const audio = fakeAudio();
    store.currentAudio = asAudio(audio);
    store.currentSource = 'https://cdn.test/seg-1.mp3';

    store.releaseAudio();

    expect(audio.pause).toHaveBeenCalled();
    expect(audio.src).toBe('');
    expect(store.currentAudio).toBeNull();
    expect(store.currentSource).toBeNull();
  });

  test('detaches the ended handler, so a released element cannot advance the playlist', () => {
    const store = usePlayerStore();
    const audio = fakeAudio();
    audio.onended = () => {};
    store.currentAudio = asAudio(audio);

    store.releaseAudio();

    expect(audio.onended).toBeNull();
  });

  test('is safe when nothing is playing', () => {
    expect(() => usePlayerStore().releaseAudio()).not.toThrow();
  });
});

describe('releaseIfSource', () => {
  test('lets go when the element is playing that source', () => {
    // `useSegmentConcatenation` revokes an expansion's blob URL; one the player
    // still holds leaves the element pointed at an address that no longer
    // resolves, and the next seek fails with nothing the reader can act on.
    const store = usePlayerStore();
    store.currentAudio = asAudio(fakeAudio('blob:expanded'));
    store.currentSource = 'blob:expanded';
    store.isPlaying = true;

    store.releaseIfSource('blob:expanded');

    expect(store.currentAudio).toBeNull();
    expect(store.isPlaying).toBe(false);
  });

  test('keeps an element playing something else', () => {
    const store = usePlayerStore();
    const audio = fakeAudio();
    store.currentAudio = asAudio(audio);
    store.currentSource = 'https://cdn.test/seg-1.mp3';
    store.isPlaying = true;

    store.releaseIfSource('blob:someone-elses');

    // Compared by src rather than by reference: Pinia wraps state in a reactive
    // proxy, so what comes back out is never `===` what went in.
    expect((store.currentAudio as { src?: string } | null)?.src).toBe('https://cdn.test/seg-1.mp3');
    expect(store.isPlaying).toBe(true);
  });
});

describe('retimeCurrentClip', () => {
  test('moves the iframe onto the expanded window', () => {
    // A media element re-reads its source on the next play, but the iframe was
    // handed a start and an end when the clip loaded and holds them.
    const store = usePlayerStore();
    store.playlist = [youtubeResult(1, { expandedWindow: { startMs: 500, endMs: 5000 } })].map(asResult);
    store.currentIndex = 0;
    yt.activeSegmentId.value = 'seg-1';

    // Read back off the store: the action compares by reference against
    // `currentResult`, which is the reactive proxy rather than the raw object.
    store.retimeCurrentClip(store.currentResult!);

    expect(yt.retimeClip).toHaveBeenCalledWith(500, 5000);
  });

  test('does nothing for a clip that is not the one on the player', () => {
    // It finished, or another card took the iframe over. The next play reads
    // the window fresh, so there is nothing to move.
    const store = usePlayerStore();
    store.playlist = [youtubeResult(1)].map(asResult);
    store.currentIndex = 0;
    yt.activeSegmentId.value = 'seg-other';

    store.retimeCurrentClip(store.currentResult!);

    expect(yt.retimeClip).not.toHaveBeenCalled();
  });

  test('does nothing for a result that is not current', () => {
    const store = usePlayerStore();
    store.playlist = [youtubeResult(1)].map(asResult);
    store.currentIndex = 0;

    store.retimeCurrentClip(asResult(youtubeResult(2)));

    expect(yt.retimeClip).not.toHaveBeenCalled();
  });

  test('does nothing for an ordinary audio clip', () => {
    const store = usePlayerStore();
    store.playlist = [audioResult(1)].map(asResult);
    store.currentIndex = 0;

    store.retimeCurrentClip(store.currentResult!);

    expect(yt.retimeClip).not.toHaveBeenCalled();
  });
});

describe('play and pause', () => {
  test('resumes the iframe when it still holds this clip', () => {
    const store = usePlayerStore();
    store.playlist = [youtubeResult(1)].map(asResult);
    store.currentIndex = 0;
    yt.activeSegmentId.value = 'seg-1';

    store.play();

    expect(yt.resume).toHaveBeenCalled();
    expect(store.isPlaying).toBe(true);
  });

  test('reloads the clip when the iframe has moved on', () => {
    const store = usePlayerStore();
    store.playlist = [youtubeResult(1)].map(asResult);
    store.currentIndex = 0;
    yt.activeSegmentId.value = 'seg-other';

    store.play();

    expect(yt.resume).not.toHaveBeenCalled();
  });

  test('resumes a live element rather than rebuilding it', () => {
    const store = usePlayerStore();
    const audio = fakeAudio();
    store.playlist = [audioResult(1)].map(asResult);
    store.currentIndex = 0;
    store.currentAudio = asAudio(audio);
    store.currentSource = 'https://cdn.test/seg-1.mp3';

    store.play();

    expect(audio.play).toHaveBeenCalled();
  });

  test('does NOT resume a stale clip -- it loads the one there is now', () => {
    // The whole point of `isCurrentAudioStale`.
    const store = usePlayerStore();
    const audio = fakeAudio();
    const result = audioResult(1);
    store.playlist = [result].map(asResult);
    store.currentIndex = 0;
    store.currentAudio = asAudio(audio);
    store.currentSource = 'https://cdn.test/seg-1.mp3';
    result.blobAudioUrl = 'blob:expanded';

    store.play();

    expect(store.currentSource).toBe('blob:expanded');
    expect(store.currentAudio).toHaveProperty('src', 'blob:expanded');
  });

  test('starts over a clip that had ended, also in a browser that has to load it again', async () => {
    vi.useFakeTimers();
    const store = usePlayerStore();
    const audio = Object.assign(fakeAudio(), { readyState: 2, ended: true, currentTime: 0.9 });
    store.playlist = [audioResult(1)].map(asResult);
    store.currentIndex = 0;
    store.currentAudio = asAudio(audio);
    store.currentSource = 'https://cdn.test/seg-1.mp3';

    store.play();
    await vi.advanceTimersByTimeAsync(PLAYABLE_WAIT_MS);
    vi.useRealTimers();

    expect(audio.play).toHaveBeenCalledTimes(2);
    expect(audio.currentTime).toBe(0);
  });

  test('pause stops the element', () => {
    const store = usePlayerStore();
    const audio = fakeAudio();
    store.currentAudio = asAudio(audio);
    store.isPlaying = true;

    store.pause();

    expect(audio.pause).toHaveBeenCalled();
    expect(store.isPlaying).toBe(false);
  });

  test('pause stops the iframe for a YouTube clip', () => {
    const store = usePlayerStore();
    store.playlist = [youtubeResult(1)].map(asResult);
    store.currentIndex = 0;
    store.isPlaying = true;

    store.pause();

    expect(yt.pause).toHaveBeenCalled();
    expect(store.isPlaying).toBe(false);
  });

  test('togglePlay pauses what is playing and plays what is paused', () => {
    const store = usePlayerStore();
    const audio = fakeAudio();
    store.playlist = [audioResult(1)].map(asResult);
    store.currentIndex = 0;
    store.currentAudio = asAudio(audio);
    store.currentSource = 'https://cdn.test/seg-1.mp3';
    store.isPlaying = true;

    store.togglePlay();
    expect(store.isPlaying).toBe(false);

    store.togglePlay();
    expect(store.isPlaying).toBe(true);
  });
});

describe('restart', () => {
  test('rewinds a live element rather than rebuilding it', () => {
    const store = usePlayerStore();
    const audio = fakeAudio();
    audio.currentTime = 5;
    store.playlist = [audioResult(1)].map(asResult);
    store.currentIndex = 0;
    store.currentAudio = asAudio(audio);
    store.currentSource = 'https://cdn.test/seg-1.mp3';

    store.restart();

    expect(audio.currentTime).toBe(0);
    expect(audio.play).toHaveBeenCalled();
  });

  test('a rewound element is NOT counted as a play at all', () => {
    // It was never a play to take back out -- the element was already loaded.
    const store = usePlayerStore();
    const audio = fakeAudio();
    store.playlist = [audioResult(1)].map(asResult);
    store.currentIndex = 0;
    store.currentAudio = asAudio(audio);
    store.currentSource = 'https://cdn.test/seg-1.mp3';
    posthog.capture.mockClear();

    store.restart();

    expect(posthog.capture.mock.calls.filter(([n]) => n === 'segment_played')).toHaveLength(0);
  });

  test('a rebuilt element IS counted, and marked as a repeat', async () => {
    // The element is gone or stale, but it is still the reader asking for the
    // same sentence again.
    const store = usePlayerStore();
    store.playlist = [audioResult(1)].map(asResult);
    store.currentIndex = 0;

    store.restart();
    await settle();

    expect(lastPlayed()).toMatchObject({ is_repeat: true });
  });

  test('restarts the iframe for a YouTube clip', () => {
    const store = usePlayerStore();
    store.playlist = [youtubeResult(1)].map(asResult);
    store.currentIndex = 0;

    store.restart();

    expect(yt.restart).toHaveBeenCalled();
    expect(store.isPlaying).toBe(true);
  });

  test('reports the replay', () => {
    const store = usePlayerStore();
    store.playlist = [audioResult(1)].map(asResult);
    store.currentIndex = 0;

    store.restart();

    expect(posthog.capture).toHaveBeenCalledWith('segment_replayed', expect.objectContaining({ segment_id: 'seg-1' }));
  });

  test('does nothing with an empty playlist', () => {
    const store = usePlayerStore();
    posthog.capture.mockClear();

    store.restart();

    expect(posthog.capture).not.toHaveBeenCalled();
  });
});

describe('hidePlayer', () => {
  test('tears everything down', () => {
    const store = usePlayerStore();
    const audio = fakeAudio();
    store.playlist = [audioResult(1)].map(asResult);
    store.currentIndex = 0;
    store.currentAudio = asAudio(audio);
    store.showPlayer = true;
    store.isPlaying = true;
    store.isImmersive = true;

    store.hidePlayer();

    expect(store).toMatchObject({
      showPlayer: false,
      playlist: [],
      currentIndex: null,
      isPlaying: false,
      isImmersive: false,
      currentAudio: null,
    });
  });

  test('stops the iframe too, not only the element', () => {
    // Closing the player while a YouTube clip is up would otherwise leave it
    // playing audio with no visible transport to stop it.
    const store = usePlayerStore();
    store.playlist = [youtubeResult(1)].map(asResult);
    store.currentIndex = 0;

    store.hidePlayer();

    expect(yt.stop).toHaveBeenCalled();
  });

  test('keeps the remembered volume and speed, which are preferences', () => {
    // They persist across sessions; the playlist deliberately does not.
    const store = usePlayerStore();
    store.setVolume(0.25);
    store.setPlaybackRate(1.5);

    store.hidePlayer();

    expect(store.volume).toBe(0.25);
    expect(store.playbackRate).toBe(1.5);
  });
});

describe('inline clip previews', () => {
  test('plays once without showing the bar, regardless of the global listening settings', async () => {
    const store = usePlayerStore();
    store.repeat = true;
    store.autoplay = true;
    const clip = asResult(audioResult(1));
    store.playPreview(clip);
    await settle();
    expect(store.showPlayer).toBe(false);
    expect(store.isPlaying).toBe(true);
    store.playPreview(clip);
    expect(store.isPlaying).toBe(false);
    store.playPreview(clip);
    await settle();
    expect(store.isPlaying).toBe(true);
    store.handleEnded();
    expect(store.isPreview).toBe(false);
    expect(store.currentResult).toBeNull();
    expect(store.isPlaying).toBe(false);
    expect(store.repeat).toBe(true);
    expect(store.autoplay).toBe(true);
  });

  test('returns to the standard bar for a regular playlist after a preview', () => {
    const store = usePlayerStore();
    store.playPreview(asResult(youtubeResult(1)));
    expect(store.showPlayer).toBe(false);
    store.setPlaylist([asResult(audioResult(2))], 0);
    expect(store.isPreview).toBe(false);
    expect(store.showPlayer).toBe(true);
  });
});

describe('setPlaylist', () => {
  test('opens the player on the chosen result', () => {
    const store = usePlayerStore();

    store.setPlaylist([audioResult(1), audioResult(2)].map(asResult), 1);

    expect(store.showPlayer).toBe(true);
    expect(store.currentIndex).toBe(1);
    expect(store.currentResult?.segment.publicId).toBe('seg-2');
  });

  test('leaves immersive mode, since a new selection is a new context', () => {
    const store = usePlayerStore();
    store.isImmersive = true;

    store.setPlaylist([asResult(audioResult(1))], 0);

    expect(store.isImmersive).toBe(false);
  });

  test('records which result in the list was opened, on the play it starts', async () => {
    const store = usePlayerStore();

    store.setPlaylist([audioResult(1), audioResult(2)].map(asResult), 1);
    await settle();

    expect(lastPlayed()).toMatchObject({ trigger: 'click', media_id: 'media-2', playlist_position: 1 });
    // One event per click: the play carries it.
    expect(posthog.capture.mock.calls.filter(([n]) => n === 'search_result_clicked')).toHaveLength(0);
  });

  test('a YouTube click is reported by its play too', () => {
    const store = usePlayerStore();

    store.setPlaylist([youtubeResult(1)].map(asResult), 0);

    expect(lastPlayed()).toMatchObject({ trigger: 'click', media_id: 'media-1' });
    expect(posthog.capture.mock.calls.filter(([n]) => n === 'search_result_clicked')).toHaveLength(0);
  });

  test('a click whose clip will not play is still counted as a click', async () => {
    // The setup double's `play` is an instance field, so swap the class for one that refuses.
    const scope = globalThis as unknown as { Audio: new () => { play: () => Promise<void> } };
    const RealAudio = scope.Audio;
    scope.Audio = class extends RealAudio {
      override play = () => Promise.reject(new DOMException('blocked', 'NotAllowedError'));
    };
    const store = usePlayerStore();

    store.setPlaylist([audioResult(1), audioResult(2)].map(asResult), 1);
    await settle();

    expect(posthog.capture).toHaveBeenCalledWith(
      'search_result_clicked',
      expect.objectContaining({ media_id: 'media-2', result_position: 1 }),
    );
    expect(lastPlayed()).toBeUndefined();
    scope.Audio = RealAudio;
  });

  test('a click superseded before its clip started is still counted as a click', () => {
    const store = usePlayerStore();

    store.setPlaylist([audioResult(1), audioResult(2)].map(asResult), 0);
    // A second click before the first clip's play() settled.
    store.setPlaylist([audioResult(1), audioResult(2)].map(asResult), 1);

    expect(posthog.capture).toHaveBeenCalledWith(
      'search_result_clicked',
      expect.objectContaining({ media_id: 'media-1', result_position: 0 }),
    );
  });

  test('closing the player before the clip started still counts the click', () => {
    const store = usePlayerStore();

    store.setPlaylist([asResult(audioResult(1))], 0);
    store.hidePlayer();

    expect(posthog.capture).toHaveBeenCalledWith(
      'search_result_clicked',
      expect.objectContaining({ result_position: 0 }),
    );
  });

  test('leaving the page before the clip started still counts the click, by beacon', () => {
    // The store hooks `pagehide` on the first click in a browser. Node has no window, so
    // give it one just for this test (not `vi.stubGlobal`: unstubbing would drop the
    // `usePostHog` stub every other test relies on).
    const listeners: Record<string, () => void> = {};
    const scope = globalThis as unknown as { window?: unknown };
    scope.window = {
      addEventListener: (type: string, fn: () => void) => {
        listeners[type] = fn;
      },
    };
    try {
      const store = usePlayerStore();
      store.setPlaylist([asResult(audioResult(1))], 0);

      listeners.pagehide?.();

      expect(posthog.capture).toHaveBeenCalledWith(
        'search_result_clicked',
        expect.objectContaining({ result_position: 0 }),
        { transport: 'sendBeacon' },
      );
    } finally {
      delete scope.window;
    }
  });

  test('an out-of-range index opens the player without a result rather than throwing', () => {
    const store = usePlayerStore();

    store.setPlaylist([asResult(audioResult(1))], 5);

    expect(store.showPlayer).toBe(true);
    expect(store.currentResult).toBeNull();
  });
});

describe('isBuffering', () => {
  /** An element still downloading: `whenPlayable` waits on its `canplaythrough`. */
  function coldAudio() {
    const listeners: Record<string, () => void> = {};
    const audio = {
      ...fakeAudio(),
      readyState: 0,
      error: null,
      addEventListener: vi.fn((event: string, handler: () => void) => {
        listeners[event] = handler;
      }),
    };
    return { audio, ready: () => listeners.canplaythrough?.() };
  }

  test('is never set for a clip that is already buffered', () => {
    const store = usePlayerStore();
    store.startAudio(asAudio(fakeAudio()), 'play');
    expect(store.isBuffering).toBe(false);
  });

  test('is set while a cold clip downloads, and cleared once it plays', async () => {
    const store = usePlayerStore();
    const { audio, ready } = coldAudio();
    store.startAudio(asAudio(audio), 'play');
    expect(store.isBuffering).toBe(true);

    ready();
    await settle();
    await settle();
    expect(store.isBuffering).toBe(false);
    expect(store.isPlaying).toBe(true);
  });

  test('is cleared by a pause that supersedes the wait', () => {
    const store = usePlayerStore();
    const { audio } = coldAudio();
    store.currentAudio = asAudio(audio);
    store.startAudio(asAudio(audio), 'play');

    store.pause();
    expect(store.isBuffering).toBe(false);
  });

  test('is cleared when the player closes mid-download', () => {
    const store = usePlayerStore();
    const { audio } = coldAudio();
    store.currentAudio = asAudio(audio);
    store.startAudio(asAudio(audio), 'play');

    store.hidePlayer();
    expect(store.isBuffering).toBe(false);
  });
});

describe('listening mode practice', () => {
  function practicing(
    overrides: Partial<{ shadowGap: 0 | 2 | 4 | 'auto'; repeatTimes: 1 | 2 | 3; autoplay: boolean }> = {},
  ) {
    const store = usePlayerStore();
    store.playlist = [audioResult(1), audioResult(2), audioResult(3)].map(asResult);
    store.currentIndex = 0;
    store.isImmersive = true;
    store.isPlaying = true;
    store.shadowGap = overrides.shadowGap ?? 0;
    store.repeatTimes = overrides.repeatTimes ?? 1;
    store.autoplay = overrides.autoplay ?? true;
    store.timesPlayed = 0;
    return store;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    return () => {
      usePlayerStore().cancelGap();
      vi.useRealTimers();
    };
  });

  test('waits out the gap before moving on, and says so', () => {
    const store = practicing({ shadowGap: 2 });

    store.handleEnded();
    expect(store.currentIndex).toBe(0);
    expect(store.gap?.ms).toBe(2000);
    expect(store.isPlaying).toBe(true);

    vi.advanceTimersByTime(2000);
    expect(store.currentIndex).toBe(1);
    expect(store.gap).toBeNull();
  });

  test('an auto gap is the clip length at the current speed', () => {
    // audioResult clips are 900ms: below the floor, so the floor applies.
    const store = practicing({ shadowGap: 'auto' });
    store.handleEnded();
    expect(store.gap?.ms).toBe(1000);
  });

  test('plays each sentence the set number of times, then moves on', () => {
    const store = practicing({ repeatTimes: 2 });

    store.handleEnded();
    expect(store.currentIndex).toBe(0);
    expect(store.timesPlayed).toBe(1);

    store.handleEnded();
    expect(store.currentIndex).toBe(1);
    expect(store.timesPlayed).toBe(0);
  });

  test('counts plays per sentence: a new one starts from zero', () => {
    const store = practicing({ repeatTimes: 3 });
    store.handleEnded();
    store.next();
    expect(store.timesPlayed).toBe(0);
  });

  test('none of it applies outside listening mode', () => {
    const store = practicing({ shadowGap: 4, repeatTimes: 3 });
    store.isImmersive = false;

    store.handleEnded();
    expect(store.gap).toBeNull();
    expect(store.currentIndex).toBe(1);
  });

  test('pausing in a gap stops there', () => {
    const store = practicing({ shadowGap: 2 });
    store.handleEnded();

    store.pause();
    vi.advanceTimersByTime(5000);
    expect(store.gap).toBeNull();
    expect(store.currentIndex).toBe(0);
  });

  test('skipping a gap moves on at once', () => {
    const store = practicing({ shadowGap: 4 });
    store.handleEnded();

    store.skipGap();
    expect(store.gap).toBeNull();
    expect(store.currentIndex).toBe(1);
  });

  test('picking another sentence mid-gap drops what the gap was waiting to do', () => {
    const store = practicing({ shadowGap: 2 });
    store.handleEnded();

    store.prev();
    store.next();
    store.next();
    vi.advanceTimersByTime(5000);
    expect(store.currentIndex).toBe(2);
  });

  test('leaving listening mode mid-gap carries on straight away', () => {
    const store = practicing({ shadowGap: 4 });
    store.handleEnded();

    store.toggleImmersive();
    expect(store.isImmersive).toBe(false);
    expect(store.gap).toBeNull();
    expect(store.currentIndex).toBe(1);
  });

  test('forever is the repeat flag, and a count turns it off', () => {
    const store = practicing();
    store.setRepeatTimes('forever');
    expect(store.repeat).toBe(true);
    store.setRepeatTimes(2);
    expect(store.repeat).toBe(false);
    expect(store.repeatTimes).toBe(2);
  });

  test('the play reports listening mode and its settings, with no event of its own', async () => {
    const store = practicing({ shadowGap: 'auto', repeatTimes: 2 });
    store.playCurrent({ trigger: 'click' });
    await settle();

    expect(lastPlayed()).toMatchObject({
      listening_mode: true,
      shadow_gap: 'auto',
      repeat_times: 2,
    });
  });
});

describe('a hands-free list', () => {
  /** Elements as the player builds them, from none. The clips in `broken` do not play. */
  const built: HTMLAudioElement[] = [];
  const broken = new Set<string>();
  let store: ReturnType<typeof usePlayerStore>;

  const clip = (n: number) => `https://cdn.test/seg-${n}.mp3`;
  const listen = (clips = 3, start = 0) =>
    store.setPlaylist(
      Array.from({ length: clips }, (_, n) => asResult(audioResult(n))),
      start,
      'handsFree',
    );
  /** The clip ends and its pause goes by. */
  const hear = async () => {
    store.handleEnded();
    await vi.advanceTimersByTimeAsync(1000);
  };
  const place = () => [store.currentResult?.segment.publicId, store.isPlaying];

  beforeEach(async () => {
    vi.useFakeTimers();
    const { Audio, fetch, navigator, window } = globalThis;
    built.length = 0;
    broken.clear();
    vi.stubGlobal(
      'Audio',
      class extends Audio {
        constructor() {
          super();
          built.push(this);
          this.play = () => (broken.has(this.src) ? Promise.reject(new Error('broken')) : Promise.resolve());
        }
      },
    );
    // Its clips never come ahead of their turn.
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    vi.stubGlobal('navigator', { onLine: true });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.resetModules();
    store = (await import('./player')).usePlayerStore();
    return () => {
      store.hidePlayer();
      vi.useRealTimers();
      vi.restoreAllMocks();
      Object.assign(globalThis, { Audio, fetch, navigator, window });
    };
  });

  test('plays every clip twice with a pause to think, from one end to the other', async () => {
    listen(2);
    expect(store.isImmersive).toBe(true);

    store.handleEnded();
    // As long as the clip, and never under a second.
    expect(store.gap?.ms).toBe(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect([...place(), store.timesPlayed]).toEqual(['seg-0', true, 1]);
    await hear();
    expect([...place(), store.timesPlayed]).toEqual(['seg-1', true, 0]);
    await hear();
    await hear();
    expect(place()).toEqual(['seg-1', false]);
  });

  test('needs only the two elements that were loaded within the tap', async () => {
    listen(6);
    expect(built.map((audio) => audio.src)).toEqual([clip(0), clip(1)]);

    const heard = [store.currentAudio?.src];
    for (let n = 1; n < 6; n++) {
      await hear();
      await hear();
      heard.push(store.currentAudio?.src);
    }

    expect(heard).toEqual([0, 1, 2, 3, 4, 5].map(clip));
    expect(built).toHaveLength(2);
  });

  test.each([1, 2])('begins again when play is pressed at the end of %i clips', async (clips) => {
    listen(clips, clips - 1);
    await hear();
    await hear();
    expect(place()).toEqual([`seg-${clips - 1}`, false]);

    store.play();
    await vi.advanceTimersByTimeAsync(0);
    expect([...place(), store.timesPlayed]).toEqual(['seg-0', true, 0]);
    expect(store.currentAudio?.src).toBe(clip(0));
  });

  test('is over past its last clip, also when that one still plays', async () => {
    listen(2, 1);
    await vi.advanceTimersByTimeAsync(0);
    const pause = vi.spyOn(store.currentAudio as HTMLAudioElement, 'pause');
    store.next();
    await vi.advanceTimersByTimeAsync(5000);

    expect(pause).toHaveBeenCalled();
    expect(place()).toEqual(['seg-1', false]);
    store.play();
    await vi.advanceTimersByTimeAsync(0);
    expect(place()).toEqual(['seg-0', true]);
  });

  test('goes to another clip without opening listening mode again', async () => {
    listen(4);
    store.toggleImmersive();
    store.handleEnded();
    store.playAt(2);
    await vi.advanceTimersByTimeAsync(5000);

    expect([...place(), store.isImmersive]).toEqual(['seg-2', true, false]);
  });

  test('keeps its pauses in the bar', async () => {
    listen();
    store.handleEnded();
    store.toggleImmersive();

    expect(store.isImmersive).toBe(false);
    expect(store.gap?.ms).toBe(1000);
  });

  test('sends nothing for its clips', async () => {
    listen();
    await hear();
    await hear();
    store.restart();

    expect(place()).toEqual(['seg-1', true]);
    expect(posthog.capture).not.toHaveBeenCalled();
  });

  test('has settings of its own, and leaves the player as it was', () => {
    store.shadowGap = 4;
    store.repeatTimes = 3;
    store.repeat = true;
    listen();
    expect([store.autoplay, store.repeat]).toEqual([true, false]);
    store.setShadowGap(2);
    store.setRepeatTimes(1);
    expect(store.practice).toEqual({ gap: 2, times: 1 });

    store.setPlaylist([asResult(audioResult(9))], 0);
    expect([store.isImmersive, store.shadowGap, store.repeatTimes]).toEqual([false, 4, 3]);
    expect([store.autoplay, store.repeat]).toEqual([false, true]);
    expect(store.practice).toEqual({ gap: 0, times: 1 });

    store.repeat = false;
    listen();
    expect(store.practice).toEqual({ gap: 2, times: 1 });
    store.setRepeatTimes('forever');
    store.hidePlayer();
    expect([store.autoplay, store.repeat, store.isHandsFree]).toEqual([false, false, false]);
  });

  test('loads a clip again when it failed ahead of its turn', async () => {
    listen();
    const load = vi.spyOn(Object.assign(built[1] as HTMLAudioElement, { error: { code: 2 } }), 'load');
    await hear();
    expect(load).not.toHaveBeenCalled();
    await hear();

    expect(place()).toEqual(['seg-1', true]);
    expect(load).toHaveBeenCalled();
  });

  test('goes past a clip that will not play', async () => {
    broken.add(clip(1));
    listen();
    await hear();
    await hear();

    expect(place()).toEqual(['seg-2', true]);
  });

  test('stops at the second one in a row, rather than run through them all', async () => {
    broken.add(clip(1)).add(clip(2));
    listen(5);
    await hear();
    await hear();

    expect(place()).toEqual(['seg-2', false]);
  });

  test('tries again when play is pressed after it stopped at clips that failed', async () => {
    broken.add(clip(1)).add(clip(2));
    listen(5);
    await hear();
    await hear();
    const load = vi.spyOn(Object.assign(store.currentAudio as HTMLAudioElement, { error: { code: 4 } }), 'load');

    // Still broken: it goes past it.
    store.play();
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalled();
    expect(place()).toEqual(['seg-3', true]);
  });

  test('waits in a tunnel for the connection to come back', async () => {
    const back: Array<() => void> = [];
    vi.stubGlobal('window', { addEventListener: (_: string, listener: () => void) => back.push(listener) });
    listen();
    await vi.advanceTimersByTimeAsync(0);
    vi.stubGlobal('navigator', { onLine: false });
    broken.add(clip(1));
    await hear();
    await hear();
    expect([...place(), store.isBuffering]).toEqual(['seg-1', true, true]);

    vi.stubGlobal('navigator', { onLine: true });
    broken.clear();
    for (const listener of back) listener();
    await vi.advanceTimersByTimeAsync(0);
    expect([...place(), store.isBuffering]).toEqual(['seg-1', true, false]);
  });
});

describe('syncPlaylist (infinite scroll)', () => {
  const page = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => asResult(audioResult(from + i)));

  test('takes an appended page and keeps the place', () => {
    const store = usePlayerStore();
    store.setPlaylist(page(1, 3), 2);

    store.syncPlaylist([...page(1, 3), ...page(4, 5)]);
    expect(store.playlist).toHaveLength(5);
    expect(store.currentIndex).toBe(2);

    store.next();
    expect(store.currentIndex).toBe(3);
  });

  test('leaves the playlist alone for a different search', () => {
    const store = usePlayerStore();
    store.setPlaylist(page(1, 3), 0);

    store.syncPlaylist(page(7, 12));
    expect(store.playlist).toHaveLength(3);
    expect(store.playlist[0]?.segment.publicId).toBe('seg-1');
  });

  test('a step past the last loaded sentence is held for the next page', () => {
    const store = usePlayerStore();
    store.setPlaylist(page(1, 2), 1);
    store.autoplay = true;

    store.handleEnded();
    expect(store.currentIndex).toBe(1);
    expect(store.isPlaying).toBe(false);
    expect(store.wantsMore).toBe('autoplay');
  });

  test('and taken once that page has loaded', () => {
    const store = usePlayerStore();
    store.setPlaylist(page(1, 2), 1);
    store.next();

    store.syncPlaylist([...page(1, 2), ...page(3, 4)]);
    store.settleWantsMore();
    expect(store.currentIndex).toBe(2);
    expect(store.wantsMore).toBeNull();
  });

  test('or dropped when there was no more to load', () => {
    const store = usePlayerStore();
    store.setPlaylist(page(1, 2), 1);
    store.next();

    store.settleWantsMore();
    expect(store.currentIndex).toBe(1);
    expect(store.wantsMore).toBeNull();
  });

  test('anything the reader does in the meantime drops it', () => {
    const store = usePlayerStore();
    for (const act of [() => store.pause(), () => store.play(), () => store.prev(), () => store.hidePlayer()]) {
      store.setPlaylist(page(1, 2), 1);
      store.next();
      act();
      expect(store.wantsMore).toBeNull();
    }
  });
});

describe('isPlaylistPrefix', () => {
  const ids = (...n: number[]) => n.map((i) => asResult(audioResult(i)));

  test('is true for the same list and for the list with pages appended', () => {
    expect(isPlaylistPrefix(ids(1, 2), ids(1, 2))).toBe(true);
    expect(isPlaylistPrefix(ids(1, 2), ids(1, 2, 3))).toBe(true);
  });

  test('is false for other results, a shorter list, or no playlist', () => {
    expect(isPlaylistPrefix(ids(1, 2), ids(2, 1, 3))).toBe(false);
    expect(isPlaylistPrefix(ids(1, 2, 3), ids(1, 2))).toBe(false);
    expect(isPlaylistPrefix([], ids(1))).toBe(false);
  });
});
