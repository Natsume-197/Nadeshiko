// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { nextTick, reactive, ref } from 'vue';
import { WORD_KINDS } from '@brigadasos/nadeshiko-shared/studyApi';
import { importedByNuxt, studyComponents, studyStubs } from '../../../../test/study-components';
import { kanaCourse } from '@brigadasos/nadeshiko-shared/studyKana';
import { settings, studyDeck, studySource, summary } from '../../../../test/study-fixtures';
import { studyI18n, studyI18nPlugin } from '../../../../test/study-i18n';
import * as addon from '~/composables/useAnkiAddon';
import * as offers from '~/composables/useAnkiOffers';
import * as draft from '~/composables/useDeckDraft';
import * as dragging from '~/composables/useDragOrder';
import * as files from '~/composables/useFilePick';
import * as newDeck from '~/composables/useNewDeck';
import * as openDecks from '~/composables/useOpenDecks';
import * as choices from '~/composables/useSourceChoices';
import * as counting from '~/composables/useSourceCount';
import * as names from '~/composables/useStudySourceName';
import type { NewDeckStart } from '~/composables/useNewDeck';
import type { CountedSource, NewSource, SourceOptions, StudySummary } from '~/utils/study';
import { takeImport } from '~/utils/studyImport/handOver';
import NewDeckWindow from './Window.vue';

vi.mock('~/utils/posthogClient', () => ({ posthog: { capture: vi.fn() } }));
vi.mock('~/utils/apiError', () => ({ handleApiError: vi.fn() }));

importedByNuxt(draft, dragging, files, newDeck, offers, openDecks, choices, counting, names);
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({
  formatNumber: (value: number) => value.toLocaleString('en'),
  formatPercent: (part: number) => `${Math.round(part * 100)}%`,
}));
vi.stubGlobal('useMediaName', () => ({ mediaName: ({ nameEn }: { nameEn: string }) => nameEn }));
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('useTrackerSync', () => ({ state: ref({ connection: null }), load: vi.fn() }));
vi.stubGlobal('usePhone', () => ref(false));
vi.stubGlobal('usePostHog', () => undefined);
const push = vi.fn();
vi.stubGlobal('useRouter', () => ({ push }));
const route = reactive({ path: '/srs' });
vi.stubGlobal('useRoute', () => route);
const door = { isSynced: ref(true) };
vi.stubGlobal('useAnkiDoor', () => door);
const said: Array<[message: string, action?: string]> = [];
let run: (() => unknown) | undefined;
vi.stubGlobal('useActionToast', () => (message: string, action?: string, then?: () => unknown) => {
  said.push(action ? [message, action] : [message]);
  run = then;
});

const show = (publicId: string, nameEn: string, more = {}) => ({
  publicId,
  slug: null,
  nameEn,
  nameJa: '',
  nameRomaji: '',
  coverUrl: `${publicId}.webp`,
  category: 'ANIME',
  airingFormat: 'TV',
  episodeCount: 12,
  ...more,
});
const BOCCHI = show('bocchi', 'Bocchi the Rock!');
const DEATH_NOTE = show('note', 'Death Note: The Beginning');
const SUZUME = show('suzume', 'Suzume', { airingFormat: 'MOVIE', episodeCount: 1 });
const query = ref('');
const [results, searched, failed] = [ref<object[]>([]), ref(''), ref(false)];
vi.stubGlobal('useMediaSearch', () => ({ query, results, searched, failed, loading: ref(false) }));
const percents = ref<Record<string, number>>({});
const percentOf = ({ publicId }: { publicId: string }) => percents.value[publicId] ?? null;
const ideas = ref<object[]>([]);
const [ideasLoaded, loadIdeas] = [ref(true), vi.fn()];
vi.stubGlobal('useShowIdeas', () => ({ ideas, percentOf, loaded: ideasLoaded, failed: ref(false), load: loadIdeas }));
const overview = ref<{ enabled: boolean; ankiConfig: { decks_query: string }; frequencyBootstrapRank: number | null }>({
  enabled: true,
  ankiConfig: { decks_query: 'deck:Mining' },
  frequencyBootstrapRank: null,
});
vi.stubGlobal('useVocabulary', () => ({ overview, loadOverview: vi.fn(), loadMediaCoverage: vi.fn() }));

/** The text that they read, once its words are found. */
const reading = {
  stage: ref('choosing'),
  text: ref<{ name: string; sentences: string[] } | null>(null),
  id: ref<number | null>(null),
};
vi.stubGlobal('useStudyText', () => ({
  ...reading,
  problem: ref(null),
  sent: ref(0),
  open: async () => {
    reading.text.value = { name: 'A song', sentences: ['夜に駆ける'] };
    reading.stage.value = 'sending';
    await nextTick();
    reading.id.value = 4;
    reading.stage.value = 'ready';
  },
  send: vi.fn(),
  clear: vi.fn(),
}));

const anki = {
  known: ref<{ names: string[]; main: string | null; needsFsrs: boolean } | null>(null),
  decks: ref<object[]>([]),
  failed: ref(false),
  busy: ref(false),
  load: vi.fn(async () => {}),
  lookWhile: vi.fn(),
  choose: vi.fn(async (_name: string) => {}),
};
vi.stubGlobal('useAnkiDeck', () => anki);
const isLinked = ref(true);
const options = ref({ words: true });
vi.stubGlobal('useAnkiAddon', (() => ({
  place: '1234567',
  known: ref({}),
  isLinked,
  options,
  ensure: async () => true,
  load: async () => true,
})) as never as typeof addon.useAnkiAddon);

const study = {
  settings: ref(settings()),
  summary: ref<StudySummary | null>(null),
  load: vi.fn(async () => {}),
  createDeck: vi.fn(async (_deck: object): Promise<number | null> => 9),
  addSources: vi.fn(async (_deck: number, _sources: NewSource[]) => true),
};
vi.stubGlobal('useStudy', () => study);

/** A source as it is asked for, whatever kind it is. */
type Asked = { kind: string; media?: string; list?: string; options?: SourceOptions };
/** What the server counts of each source, and all that was asked. */
let countOf: (source: Asked) => Partial<CountedSource>;
let marked: unknown[];
vi.stubGlobal('$fetch', async (url: string, { body = {} }: { body?: Record<string, unknown> } = {}) => {
  if (url.endsWith('/vocabulary/kanji'))
    return {
      index: [
        { character: '雨', kanken: '10級' },
        { character: '雲', kanken: '9級' },
      ],
    };
  if (url.endsWith('/sources/count')) {
    const sources = (body.sources as Asked[]).map((source): CountedSource => {
      const kinds = Object.fromEntries(WORD_KINDS.map((kind) => [kind, 10])) as CountedSource['kinds'];
      return { all: 1_560, total: 1_560, left: 1_000, known: 560, kinds, understood: 62, ...countOf(source) };
    });
    const sum = (of: 'total' | 'left') => sources.reduce((all, one) => all + one[of], 0);
    return { sources, total: sum('total'), left: sum('left') };
  }
  marked.push([url.replace('/v1/user/vocabulary', ''), body]);
  return {
    wordSets: [
      { id: 3, slug: 'jlpt-n5' },
      { id: 4, slug: 'jlpt-n4' },
      { id: 5, slug: 'jlpt-n3' },
    ],
  };
});

enableAutoUnmount(afterEach);
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  said.length = 0;
  marked = [];
  countOf = () => ({});
  door.isSynced.value = true;
  isLinked.value = true;
  options.value.words = true;
  overview.value = { enabled: true, ankiConfig: { decks_query: 'deck:Mining' }, frequencyBootstrapRank: null };
  route.path = '/srs';
  study.settings.value = settings();
  study.summary.value = summary({ known: 812, cards: 150, decks: [studyDeck()] });
  ideas.value = [BOCCHI, DEATH_NOTE, SUZUME];
  percents.value = { bocchi: 82, note: 61.4 };
  [query.value, searched.value, results.value] = ['', '', []];
  [reading.stage.value, reading.text.value, reading.id.value] = ['choosing', null, null];
  anki.known.value = { names: ['Mining', '日本語', '日本語::Core'], main: '日本語', needsFsrs: false };
  anki.decks.value = [];
});

async function open(start: NewDeckStart = {}) {
  newDeck.useNewDeck().value = start;
  const page = mount(NewDeckWindow, {
    attachTo: document.body,
    global: { plugins: [studyI18nPlugin], components: studyComponents, stubs: studyStubs },
  });
  await flushPromises();
  const at = (id: string) => page.find(`[data-testid="${id}"]`);
  return {
    page,
    at,
    step: () => at('study-new').attributes('data-step'),
    title: () => page.get('h2').text(),
    text: (id: string) => at(id).text().replace(/\s+/g, ' '),
    press: async (...ids: string[]) => {
      for (const id of ids) {
        await page.get(`[data-testid="${id}"]`).trigger('click');
        await flushPromises();
      }
    },
    /** By what the reader reads. */
    choose: async (id: string, label: string) => {
      const options = page.findAll(`[data-testid="${id}"] option`);
      const select = page.get<HTMLSelectElement>(`[data-testid="${id}"]`);
      select.element.selectedIndex = options.findIndex((option) => option.text() === label);
      await select.trigger('change');
      await flushPromises();
    },
    finish: async () => {
      await page.get('#nd-study-new-name').trigger('submit');
      await flushPromises();
    },
  };
}
const isOpen = () => newDeck.useNewDeck().value !== null;
const created = () => study.createDeck.mock.calls.at(-1)?.[0] as { name: string; sources: Asked[]; settings?: object };

describe('the bar of a show', () => {
  test('is filled as far as its number says, and one with no number keeps its place', async () => {
    // As on the site, where the styles of the window come after the ones of the bar.
    const styles = document.head.querySelector('style[data-vite-dev-id*="new/Shows.vue"]');
    document.head.append(styles as Element);
    const it = await open();
    await it.press('study-way-show');
    const bar = it.at('study-show-bocchi').get('.bar');
    // In a block, what fills it would have no size.
    expect(getComputedStyle(bar.element).display).toBe('flex');
    expect(bar.get<HTMLElement>('.bar__mature').element.style.width).toBe('82%');
    const unknown = it.at('study-show-suzume');
    expect(unknown.find('.bar').exists()).toBe(false);
    const place = getComputedStyle(unknown.get('.show__no-bar').element);
    expect([place.display, place.height]).toEqual(['block', getComputedStyle(bar.element).height]);
  });
});

describe('how many words come', () => {
  test('is known as soon as the next step opens, and the share of a show moves it with no more questions', async () => {
    const total = Array.from({ length: 101 }, (_, share) => share * 10);
    const asked = vi.fn();
    countOf = (source) => {
      asked(source);
      return { understood: null, cover: { now: 62, total, left: total } };
    };
    const it = await open();
    await it.press('study-way-show', 'study-show-bocchi');
    expect(asked).toHaveBeenCalledTimes(1);
    await it.press('study-new-next');
    expect(it.text('study-source-count')).toContain('1,560 words');
    await it.choose('study-source-what', 'Until you understand a percentage');
    expect(it.text('study-source-count')).toBe('800 words');
    expect(it.page.text()).toContain('62% now');
    expect(asked).toHaveBeenCalledTimes(1);
  });

  test('says when it could not be counted, in place of a number, and asks again when they want', async () => {
    countOf = () => {
      throw new Error('504');
    };
    const it = await open();
    await it.press('study-way-show', 'study-show-bocchi', 'study-new-next');
    expect(it.at('study-source-count').exists()).toBe(false);
    expect(it.text('study-source-count-failed')).toBe('This could not be counted. Try again');
    // Nothing of it stops them.
    expect(it.at('study-new-next').attributes('disabled')).toBeUndefined();
    countOf = () => ({});
    await it.press('study-source-count-retry');
    expect(it.text('study-source-count')).toContain('1,560 words');
  });

  test('says that a show is being prepared instead of giving all its words', async () => {
    countOf = ({ media }) => (media === 'bocchi' ? { waiting: true } : {});
    const it = await open();
    await it.press('study-way-show', 'study-show-bocchi', 'study-show-note', 'study-new-next');
    expect(it.text('study-source-count-waiting')).toBe('Preparing its sentences…');
    expect(it.at('study-source-count').exists()).toBe(false);
    expect(it.text('study-each-0')).toContain('Preparing its sentences…');
    await vi.waitFor(() => expect(it.text('study-each-1')).toContain('1,560 words'));
  });
});

describe('a new deck', () => {
  test('is made in one of the ways, which go by what is learned from them', async () => {
    const it = await open();
    const groups = it.page
      .findAll('.ways section')
      .map((group) => [group.get('h3').text(), ...group.findAll('.way b').map((name) => name.text())]);
    expect(groups).toEqual([
      ['Words', 'Anime, shows and more', 'Word list', 'Your own text'],
      ['Characters', 'Kana', 'Kanji'],
      ['Other ways to start', 'Anki', 'Empty deck'],
    ]);
    // None of them is left out.
    for (const way of newDeck.DECK_WAYS) expect(it.at(`study-way-${way}`).exists(), way).toBe(true);
  });
  test('a filtered grid can be edited before adding it to an existing deck', async () => {
    vi.stubGlobal('useNadeshikoSdk', () => ({}));
    const it = await open({ source: { kanji: { name: 'N5', characters: '食月', skill: 'recognition' } } });
    expect(it.step()).toBe('one');
    expect((it.at('kanji-study-chars').element as HTMLTextAreaElement).value).toBe('食月');
    expect((it.at('kanji-study-skill').element as HTMLSelectElement).value).toBe('Recognition');
    await it.choose('kanji-study-skill', 'Writing');
    await it.press('study-new-next');
    await it.finish();
    expect(study.addSources).toHaveBeenCalledWith(expect.any(Number), [
      expect.objectContaining({ kanji: { name: 'N5', characters: '食月', skill: 'writing', unit: 'word' } }),
    ]);
  });
  test('preserves previous kanji progression when opened from a ranked progress group', async () => {
    vi.stubGlobal('useNadeshikoSdk', () => ({}));
    const it = await open({
      source: { kanji: { name: 'Kanken 9級', characters: '明林', skill: 'writing', unit: 'word', previous: '木日' } },
    });
    expect(it.step()).toBe('one');
    await it.press('study-new-next');
    await it.finish();
    expect(study.addSources).toHaveBeenCalledWith(expect.any(Number), [
      expect.objectContaining({
        kanji: { name: 'Kanken 9級', characters: '明林', skill: 'writing', unit: 'word', previous: '木日' },
      }),
    ]);
  });
  test('Kanken levels can be multi-selected like word lists and configured together', async () => {
    vi.stubGlobal('useNadeshikoSdk', () => ({}));
    const it = await open();
    await it.press('study-way-kanji', 'study-kanji-kanken');
    await it.press('study-kanji-pick-kanken-0', 'study-kanji-pick-kanken-1', 'study-new-next');
    expect(it.step()).toBe('each');
    await it.press('study-each-0');
    await it.choose('kanji-study-skill', 'Writing and recognition');
    await it.press('study-new-for-all', 'study-new-next');
    await it.finish();
    expect(created().sources).toMatchObject([
      { kind: 'kanji', kanji: { name: 'Kanken 10級', characters: '雨', skill: 'both', unit: 'word', previous: '' } },
      { kind: 'kanji', kanji: { name: 'Kanken 9級', characters: '雲', skill: 'both', unit: 'word', previous: '雨' } },
    ]);
  });
  test('hiragana alone: its deck has every kana in order', async () => {
    const it = await open();
    await it.press('study-way-kana');
    expect(it.text('study-kana-hiragana')).toBe('あHiragana104 kana');
    expect(it.text('study-kana-katakana')).toBe('アKatakana124 kana');
    expect(it.at('study-new-kana').attributes('disabled')).toBeDefined();
    await it.press('study-kana-hiragana');
    expect(it.at('study-kana-hiragana').attributes('aria-pressed')).toBe('true');
    expect(isOpen()).toBe(true);
    await it.press('study-new-kana');
    expect(isOpen()).toBe(false);
    expect(created()).toMatchObject({
      name: 'Kana',
      sources: [{ kind: 'kanji', kanji: { name: 'Hiragana', unit: 'kana', skill: 'recognition' } }],
    });
    const [{ kanji }] = created().sources as unknown as [{ kanji: { characters: string } }];
    expect(kanji.characters).toBe(kanaCourse('hiragana'));
  });
  test('both kana go in one deck, hiragana first, and one can be left out again', async () => {
    const it = await open();
    await it.press('study-way-kana', 'study-kana-katakana', 'study-kana-hiragana', 'study-new-kana');
    expect(study.createDeck).toHaveBeenCalledTimes(1);
    const names = () => (created().sources as unknown as { kanji: { name: string } }[]).map(({ kanji }) => kanji.name);
    expect(names()).toEqual(['Hiragana', 'Katakana']);
    const again = await open();
    await again.press(
      'study-way-kana',
      'study-kana-hiragana',
      'study-kana-katakana',
      'study-kana-hiragana',
      'study-new-kana',
    );
    expect(names()).toEqual(['Katakana']);
  });
  test('katakana goes behind hiragana, in the deck of kana that is there', async () => {
    const kanji = { name: 'Hiragana', unit: 'kana', characters: kanaCourse('hiragana'), skill: 'recognition' } as const;
    const hiragana = studySource({ kind: 'kanji', list: undefined, kanji, kana: { learned: 4, total: 104 } });
    study.summary.value = summary({
      decks: [
        studyDeck({ id: 1 }),
        studyDeck({ id: 2, sources: [hiragana, studySource()] }),
        studyDeck({ id: 3, name: 'Kana', sources: [hiragana] }),
      ],
    });
    study.createDeck.mockClear();
    const it = await open();
    await it.press('study-way-kana', 'study-kana-katakana', 'study-new-kana');
    expect(study.createDeck).not.toHaveBeenCalled();
    expect(study.addSources).toHaveBeenLastCalledWith(3, [
      expect.objectContaining({
        kanji: expect.objectContaining({ name: 'Katakana', characters: kanaCourse('katakana') }),
      }),
    ]);
  });
  test('a course of kana that they have already is not made twice', async () => {
    const kanji = { name: 'Katakana', unit: 'kana', characters: kanaCourse('katakana'), skill: 'both' } as const;
    study.summary.value = summary({
      decks: [studyDeck({ sources: [studySource({ kind: 'kanji', list: undefined, kanji })] })],
    });
    const it = await open();
    await it.press('study-way-kana');
    expect(it.at('study-kana-katakana').attributes('disabled')).toBeDefined();
    expect(it.text('study-kana-katakana')).toBe('アKatakanaYou already have it');
    expect(it.at('study-kana-hiragana').attributes('disabled')).toBeUndefined();
  });
  test('Jōyō uses graduated progression with empty previous', async () => {
    vi.stubGlobal('useNadeshikoSdk', () => ({}));
    const it = await open({ way: 'kanji' });
    await it.press('study-kanji-school', 'study-kanji-pick-joyo-0', 'study-new-next', 'study-new-next');
    await it.finish();
    expect(created().sources).toMatchObject([
      { kind: 'kanji', kanji: { name: 'Jōyō', skill: 'writing', unit: 'word', previous: '' } },
    ]);
  });
  test('homophone practice sets can be chosen for a kanji level', async () => {
    vi.stubGlobal('useNadeshikoSdk', () => ({}));
    const it = await open({ way: 'kanji' });
    await it.press('study-kanji-kanken', 'study-kanji-pick-kanken-0', 'study-new-next');
    await it.choose('kanji-study-unit', 'Homophone sets');
    await it.press('study-new-next');
    await it.finish();
    expect(created().sources).toMatchObject([
      {
        kind: 'kanji',
        kanji: {
          name: 'Kanken 10級',
          characters: '雨',
          skill: 'writing',
          unit: 'homophones',
          previous: '',
        },
      },
    ]);
  });
  test('a pasted selection keeps unique characters only and can teach recognition alone', async () => {
    vi.stubGlobal('useNadeshikoSdk', () => ({}));
    const it = await open({ way: 'kanji' });
    await it.press('study-kanji-custom');
    await it.at('study-kanji-paste').setValue('山の中の山。abc');
    await it.press('study-new-next', 'study-window-back');
    expect((it.at('study-kanji-paste').element as HTMLTextAreaElement).value).toBe('山の中の山。abc');
    await it.press('study-new-next');
    await it.choose('kanji-study-unit', 'Individual kanji');
    await it.choose('kanji-study-skill', 'Recognition');
    await it.press('study-new-next');
    await it.finish();
    expect(created().sources).toMatchObject([{ kind: 'kanji', kanji: { characters: '山中', skill: 'recognition' } }]);
  });
  test('the words of a show are only read: writing them is for a deck of kanji', async () => {
    const it = await open();
    await it.press('study-way-show', 'study-show-note', 'study-new-next');
    expect(it.at('study-source-practice').exists()).toBe(false);
    await it.press('study-new-next');
    await it.finish();
    expect(created().sources[0]?.options).not.toHaveProperty('practice');
  });
  test('of a show: which of its words, and its name', async () => {
    const it = await open();
    expect(it.title()).toBe('New deck');
    await it.press('study-way-show');
    // The ones that they would understand best go first, with how much of them they know.
    expect(it.text('study-show-bocchi')).toBe('Bocchi the Rock!12 episodes82%');
    expect(it.text('study-show-suzume')).toBe('SuzumeFilm');
    expect(it.at('study-new-next').attributes('disabled')).toBeDefined();
    await it.press('study-show-note', 'study-new-next');

    // With only one, its words are asked at once.
    expect([it.step(), it.title()]).toEqual(['one', 'Death Note: The Beginning']);
    expect(it.text('study-source-count')).toBe('1,560 words · 1,000 to learn');
    await it.choose('study-source-what', 'The most common words');
    await it.press('study-source-kind-expression', 'study-new-next');
    expect(it.step()).toBe('name');
    expect(it.at('study-new-name').element).toHaveProperty('value', 'My deck');
    // They have said already what they know.
    expect(it.at('study-new-level').exists()).toBe(false);
    await it.at('study-new-name').setValue('  Thrillers ');
    await it.finish();
    expect(created()).toEqual({
      name: 'Thrillers',
      sources: [
        {
          kind: 'media',
          media: 'note',
          options: {
            what: 'common',
            amount: 5_000,
            skip: 0,
            order: 'usual',
            kanjiOnly: false,
            byEpisode: false,
            episode: null,
            listAt: null,
            without: ['expression'],
            scenes: 'any',
          },
        },
      ],
    });
    expect(isOpen()).toBe(false);
    expect(said).toEqual([['Thrillers is ready', 'Study now']]);
    run?.();
    expect(push).toHaveBeenCalledWith('/srs/learn?deck=9');
    // It opens on the start page, and the others close.
    expect(JSON.parse(localStorage.getItem('nd-study-open') ?? '')).toEqual([9]);
  });

  test('without Plus, what is part of it says so and is not chosen', async () => {
    study.summary.value = summary({ plus: false });
    const it = await open({ way: 'show' });
    await it.press('study-show-note', 'study-new-next');
    await it.choose('study-source-first', 'Most useful first (Plus)');
    expect(it.text('study-plus-note')).toContain('“Most useful first” is part of Plus');
    await it.press('study-new-next');
    await it.finish();
    expect(created().sources[0]?.options?.order ?? 'usual').toBe('usual');
  });

  describe('the most sources there can be', () => {
    const having = (count: number, plus: boolean) =>
      summary({ plus, decks: [studyDeck({ sources: Array.from({ length: count }, () => studySource()) })] });
    const isOff = () => document.querySelector<HTMLButtonElement>('[data-testid="study-new-next"]')?.disabled;

    test('without Plus, one too many says so and waits', async () => {
      study.summary.value = having(49, false);
      const it = await open({ way: 'show' });
      await it.press('study-show-bocchi');
      expect([it.at('study-plus-note').exists(), isOff()]).toEqual([false, false]);
      await it.press('study-show-note');
      expect(it.text('study-plus-note')).toContain('Without Plus you can have up to 50 sources');
      expect(isOff()).toBe(true);
      await it.press('study-show-note');
      expect([it.at('study-plus-note').exists(), isOff()]).toEqual([false, false]);
    });

    test('with Plus there is room for more', async () => {
      study.summary.value = having(50, true);
      const it = await open({ way: 'show' });
      await it.press('study-show-bocchi');
      expect([it.at('study-plus-note').exists(), isOff()]).toEqual([false, false]);
    });
  });

  test('of several: each with words of its own, in the order that they are put', async () => {
    const it = await open({ way: 'show' });
    await it.press('study-show-bocchi', 'study-show-note', 'study-show-suzume', 'study-new-next');
    expect([it.step(), it.title()]).toEqual(['each', 'What to learn from each']);
    countOf = ({ media, options }) => (media === 'note' && options?.what === 'cover' ? { total: 313, left: 93 } : {});
    await it.press('study-each-1');
    expect(it.title()).toBe('Death Note: The Beginning');
    await it.choose('study-source-what', 'Until you understand a percentage');
    expect(it.text('study-new-next')).toBe('Done');
    await it.press('study-new-next');
    await vi.waitFor(() => expect(it.text('study-each-1')).toContain('313 of 1,560 words93 to learn'));
    expect(it.text('study-each-0')).toContain('1,560 words1,000 to learn');

    // The second one first.
    await it.at('study-each-1').trigger('keydown', { key: 'ArrowUp' });
    expect(it.text('study-each-0')).toContain('Death Note');
    await it.page.findAll('.each__remove')[2]?.trigger('click');
    await it.choose('study-new-order', 'Take turns');
    // In turns nobody goes first.
    expect(it.page.findAll('[data-drag]')).toHaveLength(0);
    await it.press('study-new-next');
    await it.at('study-new-name').setValue('Anime');
    await it.finish();
    expect(created().sources.map(({ media, options }) => [media, options?.what])).toEqual([
      ['note', 'cover'],
      ['bocchi', 'all'],
    ]);
    expect(created().settings).toEqual({ newOrder: 'turns' });
  });

  test('studying by episode goes for all, and each one stays at its own', async () => {
    countOf = () => ({ episodes: { now: 5, first: 1, last: 12, list: null } });
    const it = await open({ way: 'show' });
    await it.press('study-show-bocchi', 'study-show-note', 'study-new-next', 'study-each-0', 'study-source-by-episode');
    await it.at('study-episode').get('input').setValue('5');
    await it.press('study-new-for-all');
    expect(it.text('study-each-0')).toContain('Episode 5');
    await it.press('study-new-next');
    await it.at('study-new-name').setValue('Anime');
    await it.finish();
    expect(created().sources.map(({ options }) => [options?.byEpisode, options?.episode])).toEqual([
      [true, 5],
      [true, null],
    ]);
  });

  test('what one has can go for all', async () => {
    const it = await open({ way: 'show' });
    await it.press('study-show-bocchi', 'study-show-note', 'study-new-next', 'study-each-0', 'study-source-kinds-all');
    // Without any kind of word there is nothing to learn.
    countOf = ({ options }) => (options?.without.length === WORD_KINDS.length ? { total: 0, left: 0 } : {});
    await it.press('study-source-kind-noun', 'study-new-for-all');
    expect(it.step()).toBe('each');
    await it.press('study-new-next');
    await it.finish();
    const without = WORD_KINDS.filter((kind) => kind !== 'noun');
    expect(created().sources.map(({ options }) => [...(options?.without ?? [])].sort())).toEqual([
      [...without].sort(),
      [...without].sort(),
    ]);
  });

  test('of the first words, in the order that they have', async () => {
    const it = await open({ way: 'list' });
    await it.press('study-list-starter-1500', 'study-new-next');
    expect(it.text('study-source-first')).toContain("In the list's order");
    await it.press('study-new-next');
    await it.finish();
    expect(created().sources).toMatchObject([{ kind: 'word_set', list: 'starter-1500' }]);
  });

  test('of the first words, and of any list of the groups', async () => {
    countOf = ({ list }) => ({
      all: 800,
      total: 800,
      known: 400,
      ...(list === 'jlpt-n5' ? { left: 0, known: 800 } : {}),
    });
    const it = await open({ way: 'list' });
    const first = () => it.at('study-list-starter-1500');
    expect(first().get('b').text()).toBe('First 1,500 words');
    expect(first().get('small').text()).toBe('The words you hear the most · you know 50%');
    await it.press('study-list-starter-1500', 'study-lists-jlpt');
    expect(it.title()).toBe('JLPT');
    // They know all of it.
    expect(it.at('study-list-jlpt-n5').attributes('disabled')).toBeDefined();
    expect(it.text('study-list-jlpt-n5')).toContain('you know them all');
    await it.press('study-list-jlpt-n4', 'study-window-back');
    expect(first().attributes('aria-pressed')).toBe('true');
    expect(it.at('study-lists-jlpt').get('.way__chosen').text()).toBe('1');
    await it.press('study-new-next', 'study-new-next');
    expect(it.at('study-new-name').element).toHaveProperty('value', 'My deck');
    await it.finish();
    expect(created().sources.map(({ list }) => list)).toEqual(['starter-1500', 'jlpt-n4']);
  });

  test('of a text of theirs, once its words are found', async () => {
    const it = await open({ way: 'text' });
    expect(it.at('study-new-next').attributes('disabled')).toBeDefined();
    await it.at('study-text-paste').setValue('夜に駆ける');
    await it.press('study-new-next');
    expect([it.step(), it.title()]).toEqual(['one', 'A song']);
    await it.press('study-new-next');
    await it.finish();
    expect(created()).toMatchObject({ name: 'My deck', sources: [{ kind: 'text', text: 4 }] });
  });

  test('can be empty', async () => {
    const it = await open({ way: 'empty' });
    expect(it.text('study-new')).toContain('Save words to it from any sentence, or add a title later');
    expect(it.at('study-new-create').attributes('disabled')).toBeDefined();
    await it.at('study-new-name').setValue('Mine');
    await it.finish();
    expect(created()).toEqual({ name: 'Mine', sources: [] });
    // There is nothing to study in it yet.
    expect(said).toEqual([]);
  });

  test('stays open when it could not be made', async () => {
    study.createDeck.mockResolvedValueOnce(null);
    const it = await open({ way: 'empty' });
    await it.at('study-new-name').setValue('Mine');
    await it.finish();
    expect([isOpen(), said]).toEqual([true, []]);
  });
});

test('the first deck asks what they know, and marks it before it is made', async () => {
  study.summary.value = summary();
  const it = await open({ way: 'show' });
  // Nothing is said of what they know of a show.
  expect(it.text('study-show-bocchi')).toBe('Bocchi the Rock!12 episodes');
  await it.press('study-show-bocchi', 'study-new-next', 'study-new-next');
  const levels = it.page.findAll('[data-testid="study-new-level"] option').map((level) => level.text());
  expect(levels).toEqual(['Start from zero', 'N5', 'N4', 'N3', 'N2+']);
  await it.choose('study-new-level', 'N4');
  await it.finish();
  expect(marked).toEqual([['/level', { level: 'n4' }]]);
  expect(study.createDeck).toHaveBeenCalledOnce();
  // The page behind says that it is ready.
  expect(said).toEqual([]);
});

test('to start from zero is kept too, and is not asked when they have already said it', async () => {
  study.summary.value = summary();
  const it = await open({ way: 'show' });
  await it.press('study-show-bocchi', 'study-new-next', 'study-new-next');
  await it.finish();
  expect(marked).toEqual([['/level', { level: 'zero' }]]);

  overview.value.frequencyBootstrapRank = 0;
  const again = await open({ way: 'show' });
  await again.press('study-show-bocchi', 'study-new-next', 'study-new-next');
  expect(again.at('study-new-level').exists()).toBe(false);
});

describe('more to learn from, for a deck that is there', () => {
  const start = { deck: { id: 1, name: 'JLPT N5' } };

  test('is a show, a list or a text, and not what it has', async () => {
    const it = await open(start);
    expect(it.title()).toBe('Add source');
    expect(it.page.findAll('.ways h3').map((name) => name.text())).toEqual(['Words', 'Characters']);
    expect(it.page.findAll('.way')).toHaveLength(5);
    expect(it.at('study-way-empty').exists()).toBe(false);
    await it.press('study-way-list', 'study-lists-jlpt');
    expect(it.at('study-list-jlpt-n5').attributes('disabled')).toBeDefined();
    expect(it.text('study-list-jlpt-n5')).toContain('You have it already');
    await it.press('study-list-jlpt-n4', 'study-new-next');
    expect(it.text('study-new-next')).toBe('Add source');
    await it.press('study-new-next');
    expect(study.addSources).toHaveBeenCalledWith(1, [expect.objectContaining({ kind: 'word_set', list: 'jlpt-n4' })]);
    expect(study.createDeck).not.toHaveBeenCalled();
    expect(isOpen()).toBe(false);
  });

  test('several go together, and how they come is of the deck', async () => {
    const it = await open(start);
    await it.press('study-way-show', 'study-show-bocchi', 'study-show-note', 'study-new-next');
    expect(it.at('study-new-order').exists()).toBe(false);
    expect(it.text('study-new-next')).toBe('Add 2 sources');
  });
});

test('from the page of an episode its words go to a deck of theirs, or to a new one', async () => {
  route.path = '/media/bocchi';
  const source = studySource({ list: undefined, media: { ...BOCCHI, episodes: 12, film: false }, episode: 5 });
  const it = await open({ source });
  expect([it.step(), it.title()]).toEqual(['one', 'Bocchi the Rock! · Episode 5']);
  await it.press('study-new-next');
  expect(it.title()).toBe('Which deck?');
  expect(it.at('study-new-name').exists()).toBe(false);
  await it.finish();
  expect(study.addSources).toHaveBeenCalledWith(1, [
    expect.objectContaining({ kind: 'episode', media: 'bocchi', episode: 5 }),
  ]);
  expect(said).toEqual([['Added to JLPT N5', 'Open']]);

  // The decks are read when it opens, on a page that is not of studying.
  const decks = study.summary.value;
  study.summary.value = null;
  const other = await open({ source });
  study.summary.value = decks;
  await flushPromises();
  await other.press('study-new-next');
  expect(other.at('study-new-into-1').get('input').element).toHaveProperty('checked', true);
  await other.at('study-new-into-new').get('input').setValue();
  await other.finish();
  expect(created().name).toBe('My deck');
});

test('whoever makes a deck is told once that it can have many sources', async () => {
  const fresh = await open();
  expect(fresh.text('study-new-tip')).toContain('one deck brings together several sources');
  await fresh.press('study-way-show');
  expect(fresh.at('study-new-tip').exists()).toBe(false);

  const further = await open({ way: 'show' });
  expect(further.at('study-new-tip').exists()).toBe(false);
  await further.press('study-show-note', 'study-new-next', 'study-new-next');
  expect([further.step(), further.at('study-new-tip').exists()]).toEqual(['name', true]);

  // One that is there gets sources already.
  const adding = await open({ deck: { id: 1, name: 'JLPT N5' } });
  expect(adding.at('study-new-tip').exists()).toBe(false);
});

test('a new deck is a new one, and another one of the same name gets a number', async () => {
  const before = study.summary.value;
  study.summary.value = summary({ decks: [studyDeck({ id: 1, name: 'My deck' }), studyDeck({ id: 2, name: 'Work' })] });
  const it = await open();
  await it.press('study-way-show', 'study-show-note', 'study-new-next', 'study-new-next');
  expect(it.title()).toBe('New deck');
  expect(it.at('study-new-into-1').exists()).toBe(false);
  // It was told as they began.
  expect(it.at('study-new-tip').exists()).toBe(false);
  await it.finish();
  expect(created().name).toBe('My deck 2');
  study.summary.value = before;
});

test('the places of the shows are there until they come, and until it is known what the reader has', async () => {
  const [found, has] = [ideas.value, study.summary.value];
  [ideas.value, ideasLoaded.value] = [[], false];
  const it = await open({ way: 'show' });
  expect(it.at('study-shows-loading').findAll('.place')).toHaveLength(12);
  expect(it.page.find('.nd-spinner').exists()).toBe(false);
  study.summary.value = null;
  [ideas.value, ideasLoaded.value] = [found, true];
  await flushPromises();
  expect(it.at('study-shows-loading').exists()).toBe(true);
  expect(it.page.find('.nd-spinner').exists()).toBe(false);
  study.summary.value = has;
  await flushPromises();
  expect(it.at('study-shows-loading').exists()).toBe(false);
  expect(it.at('study-show-bocchi').exists()).toBe(true);
});

describe('with Anki', () => {
  test('a deck of theirs is reviewed in both, and one inside another comes with it', async () => {
    const it = await open({ way: 'anki' });
    expect(it.title()).toBe('What would you like to do with Anki?');
    await it.press('study-way-sync');
    expect(it.page.findAll('.pick b').map((deck) => deck.text())).toEqual(['日本語', 'Mining', '日本語 › Core']);
    await it.press('study-anki-日本語::Core', 'study-anki-Mining', 'study-anki-日本語');
    expect(it.text('study-new-bring')).toBe('Add 2 decks');
    await it.press('study-new-bring');
    expect(anki.choose.mock.calls.map(([name]) => name)).toEqual(['Mining', '日本語']);
    expect([isOpen(), said.length]).toEqual([false, 1]);
  });

  test('it says how to connect one', async () => {
    isLinked.value = false;
    const it = await open({ way: 'anki' });
    await it.press('study-way-sync');
    expect(it.at('study-new-bring').exists()).toBe(false);
    expect(it.page.findAll('.sync__steps li')).toHaveLength(3);
    expect(it.text('study-anki-code')).toContain('1234567');
  });

  test('a file goes to the page that brings cards in', async () => {
    const it = await open({ way: 'anki' });
    expect(it.text('study-way-file')).toContain('or one you downloaded');
    await it.press('study-way-file');
    const file = new File(['x'], 'mining.apkg');
    const input = it.at('study-new-file');
    Object.defineProperty(input.element, 'files', { value: [file] });
    await input.trigger('change');
    expect(push).toHaveBeenCalledWith('/srs/import?from=anki');
    expect(takeImport()).toBe(file);
    // It is taken once.
    expect(takeImport()).toBeNull();
    expect(isOpen()).toBe(false);
  });

  test('words open the vocabulary picker without creating a deck', async () => {
    const it = await open();
    await it.press('study-way-anki');
    expect(it.at('study-words-enabled').exists()).toBe(true);
    await it.press('study-way-file', 'study-window-back', 'study-way-words');
    expect(push).toHaveBeenCalledWith('/tools/vocabulary?tab=sources#anki-words');
    expect(isOpen()).toBe(false);
    expect(anki.choose).not.toHaveBeenCalled();
  });

  test('the badge needs a connected add-on, enabled sync and a selection', async () => {
    options.value.words = false;
    const it = await open({ way: 'anki' });
    expect(it.at('study-words-enabled').exists()).toBe(false);
    options.value.words = true;
    isLinked.value = false;
    await nextTick();
    expect(it.at('study-words-enabled').exists()).toBe(false);
    isLinked.value = true;
    overview.value.ankiConfig.decks_query = '';
    await nextTick();
    expect(it.at('study-words-enabled').exists()).toBe(false);
  });

  test('without deck sync the words and file options still work', async () => {
    door.isSynced.value = false;
    const it = await open({ way: 'anki' });
    expect(it.at('study-way-sync').exists()).toBe(false);
    expect(it.at('study-way-words').exists()).toBe(true);
    await it.press('study-way-file');
    expect(it.step()).toBe('file');
  });
});

test('what they look for takes the place of the ideas, and says when there is none', async () => {
  const it = await open({ way: 'show' });
  query.value = 'note';
  [results.value, searched.value] = [[DEATH_NOTE], 'note'];
  await flushPromises();
  expect(it.page.findAll('.show b').map((one) => one.text())).toEqual(['Death Note: The Beginning']);
  [results.value, searched.value, query.value] = [[], 'nothing', 'nothing'];
  await flushPromises();
  expect(it.page.find('.shows__none').text()).toBe('No titles found');
});

test('there is a title of every kind, each counted by its own parts', async () => {
  const BOOK = show('book', 'Kokoro', { category: 'AUDIOBOOK', episodeCount: 9 });
  const TUBE = show('tube', 'A channel', { category: 'YOUTUBE', episodeCount: 1 });
  ideas.value = [BOCCHI, SUZUME, BOOK, TUBE];
  const it = await open({ way: 'show' });
  expect(it.page.findAll('.show small span').map((one) => one.text())).toEqual([
    '12 episodes',
    'Film',
    '9 chapters',
    '1 video',
  ]);
  const kinds = it.page.findAll('.shows__kinds label').map((one) => one.text());
  expect(kinds).toEqual(['All', 'Anime', 'Live Action', 'YouTube', 'Audiobooks']);
  await it.at('study-show-kind-AUDIOBOOK').setValue();
  expect(loadIdeas).toHaveBeenLastCalledWith('AUDIOBOOK');
  await it.press('study-show-book', 'study-new-next', 'study-new-next');
  await it.finish();
  expect(created().sources).toEqual([expect.objectContaining({ kind: 'media', media: 'book' })]);
});

test('a kind with nothing yet says so, once it is known', async () => {
  [ideas.value, ideasLoaded.value] = [[], false];
  const it = await open({ way: 'show' });
  expect(it.at('study-shows-loading').exists()).toBe(true);
  ideasLoaded.value = true;
  await nextTick();
  expect(it.page.find('.shows__none').text()).toBe('There are no titles of this kind yet');
});
