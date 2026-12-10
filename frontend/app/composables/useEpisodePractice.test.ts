import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';

const setQuery = vi.fn();
const capture = vi.fn();
const setNextEpisodePeek = vi.fn();
const setComprehensionFilter = vi.fn();
const navigateTo = vi.fn();
const overview = ref<{ access?: { unlimited: boolean }; quota?: { remaining: number } } | null>(null);
const paywallPrompt = ref<unknown>(null);

vi.stubGlobal('useQuerySync', () => ({ setQuery }));
vi.stubGlobal('usePostHog', () => ({ capture }));
vi.stubGlobal('useTrackerSync', () => ({ setNextEpisodePeek }));
vi.stubGlobal('navigateTo', navigateTo);
vi.mock('~/composables/useVocabulary', () => ({
  useVocabulary: () => ({ overview, paywallPrompt, setComprehensionFilter }),
}));

const { useEpisodePractice } = await import('./useEpisodePractice');

beforeEach(() => {
  vi.clearAllMocks();
  overview.value = { access: { unlimited: false }, quota: { remaining: 3 } };
  paywallPrompt.value = null;
});

describe('opening an episode for i+1 practice', () => {
  test('turns on i+1 and moves to the episode', () => {
    expect(useEpisodePractice().openEpisodeI1('dn', 4, { source: 'next-episode' })).toBe(true);

    expect(setComprehensionFilter).toHaveBeenCalledWith(1, 'exact');
    expect(setQuery).toHaveBeenCalledWith({ episode: '4' }, { scroll: true });
    expect(setNextEpisodePeek).not.toHaveBeenCalled();
    expect(capture).toHaveBeenCalledWith('episode_practice_clicked', {
      media_public_id: 'dn',
      episode: 4,
      source: 'next-episode',
    });
  });

  test('opens the title page when called from another page', () => {
    useEpisodePractice().openEpisodeI1('dn', 4, { source: 'episode-page', path: '/en/media/death-note?episode=4' });

    expect(navigateTo).toHaveBeenCalledWith('/en/media/death-note?episode=4');
    expect(setQuery).not.toHaveBeenCalled();
  });

  test('lets the spoiler guard through the episode when asked', () => {
    useEpisodePractice().openEpisodeI1('dn', 11, { source: 'next-episode', peek: true });

    expect(setNextEpisodePeek).toHaveBeenCalledWith('dn', true);
  });

  test('shows the paywall instead once the free searches are used up', () => {
    overview.value = { access: { unlimited: false }, quota: { remaining: 0 } };

    expect(useEpisodePractice().openEpisodeI1('dn', 11, { source: 'next-episode', peek: true })).toBe(false);
    expect(paywallPrompt.value).toEqual({ reason: 'upgrade', level: 1 });
    expect(setComprehensionFilter).not.toHaveBeenCalled();
    expect(setQuery).not.toHaveBeenCalled();
    expect(setNextEpisodePeek).not.toHaveBeenCalled();
  });

  test('never stops a reader with unlimited Smart Search', () => {
    overview.value = { access: { unlimited: true }, quota: { remaining: 0 } };

    expect(useEpisodePractice().openEpisodeI1('dn', 2, { source: 'next-episode' })).toBe(true);
  });
});
