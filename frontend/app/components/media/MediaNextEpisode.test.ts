// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { reactive, ref } from 'vue';

const route = reactive<{ query: Record<string, string> }>({ query: {} });
const setQuery = vi.fn();
const capture = vi.fn();
const setNextEpisodePeek = vi.fn();
const status = ref<{ status: string; progress: number } | null>({ status: 'WATCHING', progress: 7 });

const overview = ref<{ access?: { unlimited: boolean }; quota?: { remaining: number } } | null>({
  access: { unlimited: false },
  quota: { remaining: 3 },
});
const isEnabled = ref(true);
const hasProfile = ref(true);
const episodeComprehension = ref<Record<string, Record<string, Record<string, number>>>>({});
const paywallPrompt = ref<unknown>(null);
const loadEpisodeComprehension = vi.fn();
const setComprehensionFilter = vi.fn();

vi.stubGlobal('useI18n', () => ({
  t: (key: string, values: Record<string, unknown> = {}) => `${key} ${values.episode ?? ''}`.trim(),
}));
vi.stubGlobal('useFormat', () => ({ formatNumber: (n: number) => String(n) }));
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useQuerySync', () => ({ setQuery }));
vi.stubGlobal('usePostHog', () => ({ capture }));
vi.stubGlobal('useTrackerSync', () => ({ titleStatus: () => status.value, setNextEpisodePeek }));
const openEpisodeI1 = vi.fn();
vi.stubGlobal('useEpisodePractice', () => ({ openEpisodeI1 }));
vi.mock('~/composables/useVocabulary', () => ({
  useVocabulary: () => ({
    overview,
    isEnabled,
    hasProfile,
    episodeComprehension,
    paywallPrompt,
    loadEpisodeComprehension,
    setComprehensionFilter,
  }),
}));

import MediaNextEpisode from './MediaNextEpisode.vue';

const MEDIA = { publicId: 'bocchi' } as never;

function render() {
  return mount(MediaNextEpisode, { props: { media: MEDIA } });
}

beforeEach(() => {
  vi.clearAllMocks();
  route.query = {};
  status.value = { status: 'WATCHING', progress: 7 };
  overview.value = { access: { unlimited: false }, quota: { remaining: 3 } };
  episodeComprehension.value = {
    bocchi: { '8': { knownWordPct: 91.4, i0Count: 30, i1Count: 42, i2Count: 9, totalRated: 100 } },
  };
});

afterEach(() => {
  paywallPrompt.value = null;
});

describe('the next-episode line', () => {
  test('shows the episode after the progress with its coverage and i+1 count', async () => {
    const wrapper = render();
    await flushPromises();

    expect(loadEpisodeComprehension).toHaveBeenCalledWith('bocchi');
    const line = wrapper.find('[data-testid="media-next-episode"]');
    expect(line.text()).toContain('trackerTitle.next 8');
    expect(line.text()).toContain('91%');
    expect(wrapper.find('[data-testid="media-next-episode-i1"]').text()).toBe('42 i+1');
  });

  test.each(['COMPLETED', 'PLANNING', 'DROPPED'])('is hidden for a %s title', (state) => {
    status.value = { status: state, progress: 7 };
    expect(render().find('[data-testid="media-next-episode"]').exists()).toBe(false);
  });

  test('is hidden when the next episode is not on Nadeshiko', () => {
    status.value = { status: 'WATCHING', progress: 12 };
    expect(render().find('[data-testid="media-next-episode"]').exists()).toBe(false);
  });

  test('opens the i+1 sentences of that episode and lets the guard through it', async () => {
    const wrapper = render();
    await wrapper.find('[data-testid="media-next-episode-i1"]').trigger('click');

    expect(openEpisodeI1).toHaveBeenCalledWith('bocchi', 8, { source: 'next-episode', peek: true });
  });

  test('puts the guard back when the reader leaves that episode', async () => {
    route.query = { episode: '8' };
    render();
    route.query = { episode: '3' };
    await flushPromises();

    expect(setNextEpisodePeek).toHaveBeenCalledWith('bocchi', false);
  });
});
