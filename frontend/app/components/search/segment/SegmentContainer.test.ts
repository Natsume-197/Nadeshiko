// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { ref } from 'vue';
import { storeToRefs } from 'pinia';
import { formatMs } from '~/utils/misc';
import { youtubeWatchUrl } from '~/utils/media';

/** Spoiler reveals are per-card and per-language. Hidden translations must be absent, not blurred. */
const englishMode = ref('visible');
const spanishMode = ref('visible');
const translationLanguages = ref(['EN', 'ES']);
const expanded = ref(false);
const shouldBlur = vi.fn((_rating: string) => false);

vi.stubGlobal('useI18n', () => ({ t: (k: string) => k, locale: ref('en') }));
vi.stubGlobal('useTranslationVisibility', () => ({
  englishMode,
  spanishMode,
  modeFor: (language: 'EN' | 'ES') => (language === 'EN' ? englishMode.value : spanishMode.value),
}));
vi.stubGlobal('useTranslationLanguages', () => ({ languages: translationLanguages }));
vi.stubGlobal('useMediaName', () => ({ mediaName: (m: Record<string, string>) => m.nameEn ?? '' }));
vi.stubGlobal('useContentRating', () => ({ shouldBlur, isRestricted: () => false }));
vi.stubGlobal('useHiddenMedia', () => ({ isMediaHidden: () => false, hiddenMediaIds: ref(new Set()) }));
vi.stubGlobal('useModalState', () => ({
  isAnyModalOpen: ref(false),
  registerModal: vi.fn(),
  unregisterModal: vi.fn(),
  isTopModal: () => true,
}));
vi.stubGlobal('useMotionPreference', () => ({ scrollBehavior: () => 'smooth', prefersReducedMotion: ref(false) }));
vi.stubGlobal('useSegmentConcatenation', () => ({
  revertActiveConcatenation: vi.fn(),
  concatenatedResult: ref(null),
  isConcatenated: () => expanded.value,
  isConcatenating: ref(false),
  loadNextSegment: vi.fn(),
}));
vi.stubGlobal('useYoutubeSegmentPlayer', () => ({
  activeSegmentId: ref(null),
  clipProgress: ref(0),
  hostId: (publicId: string) => `yt-host-${publicId}`,
  preload: vi.fn(),
  play: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  restart: vi.fn(),
  retimeClip: vi.fn(),
  seekToClipFraction: vi.fn(),
  setVolume: vi.fn(),
  setPlaybackRate: vi.fn(),
  stop: vi.fn(),
}));
vi.stubGlobal('useLocalePath', () => (p: unknown) => (typeof p === 'string' ? p : JSON.stringify(p)));
vi.stubGlobal('useRoute', () => ({ params: {}, query: {} }));
const routerPush = vi.fn();
vi.stubGlobal('useRouter', () => ({ push: routerPush }));
vi.stubGlobal('usePostHog', () => ({ capture: vi.fn() }));
vi.stubGlobal('useNadeshikoSdk', () => ({}));

// The REAL `storeToRefs`, because `usePlayerStore`, `userStore` and `ankiStore`
// are imported directly rather than auto-imported -- a `stubGlobal` for them
// never applies, the genuine Pinia stores are used (the suite activates a fresh
// Pinia per test), and a fake `storeToRefs` hands back plain values where the
// component expects refs.
vi.stubGlobal('storeToRefs', storeToRefs);

import SegmentContainer from './SegmentContainer.vue';
import YomitanStop from '~/components/common/YomitanStop.vue';

function segment(publicId: string, over: Record<string, unknown> = {}) {
  return {
    segment: {
      publicId,
      contentRating: 'SAFE',
      textJa: { content: `日本語 ${publicId}`, highlight: null },
      textEn: { content: `english ${publicId}` },
      textEs: { content: `espanol ${publicId}` },
      episode: 1,
      startTimeMs: 0,
      endTimeMs: 1000,
      urls: { imageUrl: 'i.png', audioUrl: 'a.mp3', videoUrl: null },
      ...(over.segment as Record<string, unknown>),
    },
    media: { publicId: 'm1', nameEn: 'Bocchi', slug: 'bocchi', category: 'ANIME' },
    ...over,
  };
}

const mounted: { unmount: () => void }[] = [];

function render(results: unknown[], props: Record<string, unknown> = {}) {
  const wrapper = mount(SegmentContainer, {
    props: { searchData: { results } as never, isLoading: false, ...props },
    global: {
      // Template auto-imports go in `mocks`, NOT `stubGlobal`: the compiled
      // render resolves them as `_ctx.formatMs`, through the component
      // instance, so a global is never consulted and the failure is a
      // render-time TypeError. Real implementations rather than fakes.
      mocks: { $t: (k: string) => k, formatMs, youtubeWatchUrl },
      stubs: {
        'i18n-t': { props: ['keypath'], template: '<span>{{ keypath }}<slot name="link" /></span>' },
        CommonBaseModal: { props: ['open'], template: '<div v-if="open"><slot /></div>' },
        UiBaseIcon: true,
        NuxtLink: { props: ['to'], template: '<a><slot /></a>' },
        NuxtImg: true,
        SearchSegmentTokenText: {
          props: ['result', 'grammarSpans'],
          emits: ['token-click'],
          template: `<span :data-marks="JSON.stringify(grammarSpans ?? null)">{{ result?.segment?.textJa?.content }}<i data-testid="word" @click="$emit('token-click', '本当')" /><i data-testid="kanji" @click="$emit('token-click', '本', { contains: true })" /></span>`,
        },
        SearchSegmentActionsContainer: {
          props: ['content', 'grammarPanelId', 'grammarOpen'],
          emits: ['toggle-grammar'],
          template: `<button v-if="grammarPanelId" data-testid="toggle-grammar" :aria-controls="grammarPanelId"
            :aria-expanded="String(grammarOpen)" @click="$emit('toggle-grammar', content)" />`,
        },
        SearchSegmentGrammar: {
          props: ['publicId', 'mediaPublicId'],
          emits: ['mark'],
          template: `<div data-testid="segment-grammar" @click="$emit('mark', [{ b: 1, e: 3 }])">{{ publicId }}</div>`,
        },
        SearchModalSegmentEdit: true,
        SearchModalReport: true,
        SearchModalAnkiNotes: true,
        SearchSegmentAudioButton: true,
        CommonYomitanStop: YomitanStop,
      },
      config: { warnHandler: () => {} },
    },
  });
  mounted.push(wrapper);
  return wrapper;
}

const cards = (w: ReturnType<typeof render>) => w.findAll('[data-testid="segment-card"]');
/** The clickable wrapper around each translation -- the badge beside it is a
 *  label with no handler. */
const revealTargets = (w: ReturnType<typeof render>) => w.findAll('[data-testid="translation-text"] > span');
/** Whether each translation on the page is still covered. */
const covered = (w: ReturnType<typeof render>) =>
  w.findAll('[data-testid="translation-content"]').map((n) => n.classes().includes('nd-translation-spoiler'));

beforeEach(() => {
  shouldBlur.mockReturnValue(false);
  expanded.value = false;
  englishMode.value = 'visible';
  spanishMode.value = 'visible';
  translationLanguages.value = ['EN', 'ES'];
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

describe('the card list', () => {
  test('renders one card per result', () => {
    expect(cards(render([segment('a'), segment('b')]))).toHaveLength(2);
  });

  test('an empty payload renders no cards rather than failing', () => {
    expect(cards(render([]))).toHaveLength(0);
  });

  test('shows the Japanese each card was found by', () => {
    expect(
      render([segment('a')])
        .get('[data-testid="segment-japanese-text"]')
        .text(),
    ).toContain('日本語 a');
  });

  // The row around the sentence is `yomitan-ignore`. Without text right after the sentence, Yomitan's range ran
  // to the end of the document and a match taking the trailing punctuation selected the whole page.
  test('ends the Japanese with a hidden marker that Yomitan reads as text', () => {
    const stop = render([segment('a')]).get('[data-testid="segment-japanese-text"] .yomitan-stop');
    expect(stop.attributes('aria-hidden')).toBe('true');
    expect(stop.element.textContent).toBe('\n⁣');
  });

  test('renders corpus markup as text while preserving search highlights', () => {
    const wrapper = render([
      segment('a', {
        segment: {
          publicId: 'a',
          textJa: { content: '<img src=x onerror=alert(1)>', highlight: '<em>日本語</em><script>alert(1)</script>' },
          textEn: { content: '<img src=x onerror=alert(1)>', highlight: '<span class="highlight-tail">English</span>' },
          textEs: { content: 'espanol a' },
          episode: 1,
          startTimeMs: 0,
          endTimeMs: 1000,
          urls: { imageUrl: 'i.png', audioUrl: 'a.mp3', videoUrl: null },
        },
      }),
    ]);

    expect(wrapper.find('[data-testid="segment-japanese-text"]').html()).toContain(
      '&lt;script&gt;alert(1)&lt;/script&gt;',
    );
    expect(wrapper.find('[data-testid="segment-japanese-text"] em').text()).toBe('日本語');
    expect(wrapper.find('[data-testid="translation-content"] .highlight-tail').text()).toBe('English');
    expect(wrapper.find('[data-testid="segment-japanese-text"] img').exists()).toBe(false);
  });

  test('does not treat raw Japanese or translations as highlighter HTML', () => {
    const wrapper = render([
      segment('a', {
        segment: {
          publicId: 'a',
          textJa: { content: '<em>raw Japanese</em>' },
          textEn: { content: '<img src=x onerror=alert(1)>raw English' },
          textEs: { content: 'espanol a' },
          episode: 1,
          startTimeMs: 0,
          endTimeMs: 1000,
          urls: { imageUrl: 'i.png', audioUrl: 'a.mp3', videoUrl: null },
        },
      }),
    ]);

    const japanese = wrapper.find('[data-testid="segment-japanese-text"]');
    const translation = wrapper.find('[data-testid="translation-content"]');
    expect(japanese.html()).toContain('&lt;em&gt;raw Japanese&lt;/em&gt;');
    expect(japanese.find('em').exists()).toBe(false);
    expect(translation.html()).toContain('&lt;img src=x onerror=alert(1)&gt;raw English');
    expect(translation.find('img').exists()).toBe(false);
  });
});

describe('searching from the word card', () => {
  test('a word searches for itself, and a kanji searches inside words', async () => {
    routerPush.mockClear();
    // Only a sentence with stored tokens gets the clickable text.
    const tokens = [{ s: '本当', d: '本当', r: 'ホントウ', b: 0, e: 2, p: '名詞' }];
    const result = segment('a');
    result.segment.textJa = { content: '本当', highlight: null, tokens } as never;
    const wrapper = render([result]);

    await wrapper.find('[data-testid="word"]').trigger('click');
    await wrapper.find('[data-testid="kanji"]').trigger('click');

    expect(routerPush.mock.calls.map(([to]) => to)).toEqual([
      { path: `/search/${encodeURIComponent('本当')}`, query: {} },
      { path: `/search/${encodeURIComponent('本')}`, query: { match: 'contains' } },
    ]);
  });
});

describe('screenshot zoom availability', () => {
  test('keeps screenshots out of the tab order and opens zoom on click', async () => {
    const wrapper = render([segment('a')]);
    const image = wrapper.get('[data-testid="segment-image"]');

    expect(image.element.tagName).toBe('IMG');
    expect(image.element.closest('button')).toBeNull();
    expect((image.element as HTMLImageElement).tabIndex).toBe(-1);

    await image.trigger('click');
    expect(wrapper.find('[data-testid="zoomed-image"]').exists()).toBe(true);

    await wrapper.get('[data-testid="zoomed-image"]').trigger('click');
    expect(wrapper.find('[data-testid="zoomed-image"]').exists()).toBe(false);
  });

  test('only zooms a blurred screenshot while that card is revealed', async () => {
    shouldBlur.mockImplementation((rating) => rating === 'QUESTIONABLE');
    const first = segment('a');
    const second = segment('b');
    first.segment.contentRating = 'QUESTIONABLE';
    second.segment.contentRating = 'QUESTIONABLE';
    const wrapper = render([first, second]);
    const images = wrapper.findAll('[data-testid="segment-image"]');
    const reveal = cards(wrapper)[0]!
      .findAll('button')
      .find((button) => button.text() === 'segment.contentRatingShow')!;
    const zoomOpen = () => wrapper.find('[data-testid="zoomed-image"]').exists();

    await images[0]!.trigger('click');
    expect(zoomOpen()).toBe(false);

    await reveal.trigger('click');
    await images[0]!.trigger('click');
    expect(zoomOpen()).toBe(true);

    await wrapper.get('[data-testid="zoomed-image"]').trigger('click');
    await images[1]!.trigger('click');
    expect(zoomOpen()).toBe(false);

    await reveal.trigger('click');
    await images[0]!.trigger('click');
    expect(zoomOpen()).toBe(false);
  });
});

describe('which translation rows exist', () => {
  test('both, in the account’s order', () => {
    const wrapper = render([segment('a')]);

    expect(wrapper.findAll('[data-testid^="translation-row-"]').map((r) => r.attributes('data-testid'))).toEqual([
      'translation-row-EN',
      'translation-row-ES',
    ]);
  });

  test('follows the account’s language order, not a fixed one', () => {
    translationLanguages.value = ['ES', 'EN'];
    const wrapper = render([segment('a')]);

    expect(wrapper.findAll('[data-testid^="translation-row-"]').map((r) => r.attributes('data-testid'))).toEqual([
      'translation-row-ES',
      'translation-row-EN',
    ]);
  });

  test('a HIDDEN language is absent, not merely blurred', () => {
    // Blurred still ships the text to the page, where it is one selection away;
    // a reader who turned a language off wants it gone.
    spanishMode.value = 'hidden';
    const wrapper = render([segment('a')]);

    expect(wrapper.find('[data-testid="translation-row-ES"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="translation-row-EN"]').exists()).toBe(true);
  });
});

describe('the spoiler reveal', () => {
  beforeEach(() => {
    englishMode.value = 'spoiler';
    spanishMode.value = 'hidden';
  });

  test('starts covered', () => {
    expect(covered(render([segment('a')]))).toEqual([true]);
  });

  test('a click reveals that card’s translation', async () => {
    const wrapper = render([segment('a')]);

    await revealTargets(wrapper)[0]!.trigger('click');

    expect(covered(wrapper)).toEqual([false]);
  });

  test('and reveals ONLY that card, not every card on the page', async () => {
    // Keyed per card as well as per language. Keyed on the language alone, one
    // click uncovers the whole page and the reader's exercise is over -- in the
    // one direction that cannot be undone.
    const wrapper = render([segment('a'), segment('b'), segment('c')]);

    await revealTargets(wrapper)[0]!.trigger('click');

    expect(covered(wrapper)).toEqual([false, true, true]);
  });

  test('clicking again covers it back up', async () => {
    const wrapper = render([segment('a')]);

    await revealTargets(wrapper)[0]!.trigger('click');
    await revealTargets(wrapper)[0]!.trigger('click');

    expect(covered(wrapper)).toEqual([true]);
  });

  test('revealing English leaves Spanish covered on the same card', async () => {
    // Keyed per language as well as per card, which is the other half.
    spanishMode.value = 'spoiler';
    const wrapper = render([segment('a')]);

    await revealTargets(wrapper)[0]!.trigger('click');

    expect(covered(wrapper)).toEqual([false, true]);
  });

  test('a visible translation is not clickable at all', async () => {
    englishMode.value = 'visible';
    const wrapper = render([segment('a')]);

    await revealTargets(wrapper)[0]!.trigger('click');

    expect(covered(wrapper)).toEqual([false]);
  });
});

describe('the existing no-results view', () => {
  test('keeps the original view and copy exactly for missing content', () => {
    const original = render([]);
    const missing = render([], { failure: { kind: 'not-found' } });
    const originalView = original.get('section').element.cloneNode(true) as HTMLElement;
    const missingView = missing.get('section').element.cloneNode(true) as HTMLElement;
    missingView.removeAttribute('role');
    missingView.removeAttribute('data-testid');
    expect(missingView.outerHTML).toBe(originalView.outerHTML);
    expect(missing.get('h1').text()).toBe('searchpage.main.labels.noresults');
    expect(missing.find('a[href="https://www.immersionkit.com"]').exists()).toBe(true);
    expect(missing.find('[data-testid="no-results-requests"]').exists()).toBe(true);
  });

  test.each([
    ['invalid-request', 'invalidRequest'],
    ['rate-limited', 'rateLimited'],
    ['quota-exceeded', 'quotaExceeded'],
    ['unavailable', 'unavailable'],
  ])('uses the new %s text without dropping Haruhi or the requests link', (kind, key) => {
    const wrapper = render([], { failure: { kind } });
    const view = wrapper.get('[data-testid="search-failure-notice"]');
    expect(view.attributes('class')).toBe('w-full py-10');
    expect(view.get('img').attributes('src')).toBe('/assets/no-results.gif');
    expect(view.get('img').element.parentElement?.className).toBe(
      'flex flex-col items-center max-w-lg mx-auto text-center',
    );
    expect(view.get('h1').attributes('class')).toBe('text-balance text-2xl font-semibold text-ink md:text-3xl');
    expect(view.get('h1').text()).toBe(`searchErrors.${key}.title`);
    expect(view.get('p').text()).toBe(`searchErrors.${key}.message`);
    expect(view.find('[data-testid="no-results-requests"]').exists()).toBe(true);
    expect(view.find('h2').exists()).toBe(false);
  });

  test('keeps the existing failure view while retrying, rather than showing a loading skeleton', () => {
    const wrapper = render([], { failure: { kind: 'unavailable' }, isLoading: true });
    expect(wrapper.get('[data-testid="search-failure-notice"] img').attributes('src')).toBe('/assets/no-results.gif');
    expect(wrapper.find('[data-testid="no-results-requests"]').exists()).toBe(true);
  });

  test('does not render raw API details in the existing view', () => {
    const wrapper = render([], {
      failure: { kind: 'invalid-request', detail: 'SQL secret-token <script>alert(1)</script>' },
    });
    expect(wrapper.text()).not.toContain('SQL');
    expect(wrapper.text()).not.toContain('secret-token');
    expect(wrapper.find('script').exists()).toBe(false);
  });
});

describe('a YouTube segment names its video', () => {
  const youtube = (over: Record<string, unknown> = {}) =>
    segment('yt1', {
      media: { publicId: 'c1', nameEn: 'にほんごのじかん', slug: 'nihongo', category: 'YOUTUBE' },
      segment: {
        publicId: 'yt1',
        contentRating: 'SAFE',
        textJa: { content: '日本語', highlight: null },
        textEn: { content: 'english' },
        textEs: { content: 'espanol' },
        episode: 4,
        startTimeMs: 12_000,
        endTimeMs: 13_000,
        urls: { imageUrl: 'i.png', audioUrl: 'a.mp3', videoUrl: null },
        ...over,
      },
    });

  test('by its title, next to the link out to YouTube', () => {
    const w = render([youtube({ episodeTitle: 'EP03-4 | Comprehensible Input', externalVideoId: '3NDqIz2jJGA' })]);

    const episode = w.get('[data-testid="segment-episode-link"]');
    expect(episode.text()).toBe('EP03-4 | Comprehensible Input');
    // The row cuts a long title to one line; the full title stays in the tooltip.
    expect(episode.attributes('title')).toBe('EP03-4 | Comprehensible Input');
    expect(episode.classes()).toContain('truncate');
    expect(w.get('[data-testid="segment-youtube-link"]').attributes('href')).toBe(
      youtubeWatchUrl('3NDqIz2jJGA', 12_000),
    );
  });

  test('as "Video N" without a title, with no stray separator when there is no video id', () => {
    const w = render([youtube()]);

    expect(w.get('[data-testid="segment-episode-link"]').text()).toBe('searchpage.main.labels.video');
    expect(w.find('[data-testid="segment-youtube-link"]').exists()).toBe(false);
    expect(w.get('[data-testid="segment-media-info"]').text()).not.toMatch(/•\s*•/);
  });
});

describe('a sentence’s grammar', () => {
  const withTokens = (id: string) =>
    segment(id, {
      segment: {
        publicId: id,
        textJa: { content: '食べたい', tokens: [{ s: '食べたい', b: 0, e: 4 }] },
        textEn: { content: 'e' },
        textEs: { content: 'e' },
        urls: { imageUrl: 'i.png', audioUrl: 'a.mp3', videoUrl: null },
      },
    });
  const panels = (w: ReturnType<typeof render>) => w.findAll('[data-testid="segment-grammar"]').map((p) => p.text());
  const marks = (w: ReturnType<typeof render>) =>
    w.findAll('[data-marks]').map((node) => JSON.parse(node.attributes('data-marks') ?? 'null'));

  test('opens under its own card and marks its own sentence, until it is closed', async () => {
    const w = render([withTokens('a'), withTokens('b')]);
    expect(panels(w)).toEqual([]);

    const second = w.findAll('[data-testid="toggle-grammar"]')[1]!;
    await second.trigger('click');
    expect(panels(w)).toEqual(['b']);
    expect(w.get('[data-testid="segment-grammar"]').attributes('id')).toBe(second.attributes('aria-controls'));

    await w.get('[data-testid="segment-grammar"]').trigger('click');
    expect(marks(w)).toEqual([null, [{ b: 1, e: 3 }]]);

    await second.trigger('click');
    expect(panels(w)).toEqual([]);
    expect(marks(w)).toEqual([null, null]);
  });

  test('G opens it for the card the arrows are on', async () => {
    const w = render([withTokens('a'), withTokens('b')]);
    const press = async (code: string) => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code }));
      await w.vm.$nextTick();
    };
    await press('KeyG');
    expect(panels(w)).toEqual([]);

    await press('ArrowDown');
    await press('KeyG');
    expect(panels(w)).toEqual(['a']);
    await press('KeyG');
    expect(panels(w)).toEqual([]);
  });

  test('marks nothing in an expanded sentence, whose text no longer starts where the positions count from', async () => {
    const w = render([withTokens('a')]);
    await w.get('[data-testid="toggle-grammar"]').trigger('click');
    await w.get('[data-testid="segment-grammar"]').trigger('click');
    expect(marks(w)).toEqual([[{ b: 1, e: 3 }]]);

    expanded.value = true;
    await w.vm.$nextTick();
    expect(marks(w)).toEqual([null]);
  });

  test('is not offered while choosing a replacement sentence, nor where the actions are hidden', () => {
    expect(
      render([withTokens('a')], { selectedSegmentId: '' })
        .find('[data-testid="toggle-grammar"]')
        .exists(),
    ).toBe(false);
    expect(
      render([withTokens('a')], { hideActions: true })
        .find('[data-testid="toggle-grammar"]')
        .exists(),
    ).toBe(false);
  });
});
