// @vitest-environment happy-dom
import { usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import type { MissingFile, StudyImport } from '@brigadasos/nadeshiko-shared/studyImport';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { reactive, ref } from 'vue';
import { createMemoryHistory, createRouter, RouterLink, useRoute, useRouter } from 'vue-router';
import { ankiAddonServer, ankiLink } from '../../../test/anki-addon-server';
import { fetchFrom } from '../../../test/fetch-from';
import { ownFilesServer } from '../../../test/own-files-server';
import { studyComponents } from '../../../test/study-components';
import { studyI18n, studyI18nPlugin } from '../../../test/study-i18n';
import { importServer } from '../../../test/study-import-server';
import FilesComing from '~/components/study/FilesComing.vue';
import Recent from '~/components/study/import/Recent.vue';
import AnkiAddonCards from '~/components/user/AnkiAddonCards.vue';
import { useAnkiAddon } from '~/composables/useAnkiAddon';
import { useAnkiDoor, useKnownAnkiDeck } from '~/composables/useAnkiDeck';
import { useStudyFiles } from '~/composables/useStudyFiles';
import { useStudyImport } from '~/composables/useStudyImport';
import type { AnkiChoice, AnkiOverview } from '~/utils/studyImport/anki';
import { chunkOf } from '~/utils/studyImport/cards';
import { fileWork } from '~/utils/studyImport/openFile';
import type { OwnFiles } from '~/utils/studyImport/ownFiles';
import type { OtherApp } from '~/utils/studyImport/reading';

vi.mock('~/utils/posthogClient', () => ({ posthog: { capture: vi.fn() } }));
vi.mock('~/utils/apiError', async (original) => ({
  ...(await original<typeof import('~/utils/apiError')>()),
  handleApiError: vi.fn(),
}));
/** What the next file has, when it is of Anki. */
let opened: OtherApp | null = null;
// The reading itself, without its worker.
vi.mock('~/utils/studyImport/reading', () => ({
  openLiveAnki: async () => liveAnki,
  openFile: async (file: File, timeZone: string) => {
    if (opened) return opened;
    const work = fileWork(() => Promise.reject(new Error('no Anki file here')));
    return { ...(await work.open(file, timeZone)), read: work.read, chunk: work.chunk, files: null, close: () => {} };
  },
}));

const user = reactive({ userId: '7' as string | null, isLoggedIn: true, preferences: {} });
const settings = ref<{ started: boolean } | null>({ started: false });
vi.stubGlobal('definePageMeta', () => {});
vi.stubGlobal('useSeoMeta', () => {});
vi.stubGlobal('useCanAskAnki', useCanAskAnki);
vi.stubGlobal('useFilePick', useFilePick);
vi.stubGlobal('useLeaveOnSignOut', useLeaveOnSignOut);
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({
  formatNumber: (value: number) => value.toLocaleString('en'),
  formatPercent: (value: number) => `${Math.round(value * 100)}%`,
  formatDate: () => '3 Dec 2026',
}));
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('useRoute', useRoute);
vi.stubGlobal('useRouter', useRouter);
vi.stubGlobal('userStore', () => user);
const anki = {
  activeProfile: null,
  connectFailure: null as string | null,
  executeAction: vi.fn(async (): Promise<object | null> => ({ result: { permission: 'granted' }, error: null })),
};
vi.stubGlobal('ankiStore', () => anki);
vi.stubGlobal('useStudy', () => ({ settings, load: vi.fn() }));
vi.stubGlobal('useStudyImport', useStudyImport);
vi.stubGlobal('useStudyFiles', useStudyFiles);
vi.stubGlobal('useOfflineStudy', () => ({ refresh: vi.fn() }));
/** What the quiet lines have said. */
const said: string[] = [];
vi.stubGlobal('useActionToast', () => (message: string) => void said.push(message));
let state: Map<string, ReturnType<typeof ref>>;
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!state.has(key)) state.set(key, ref(init()));
  return state.get(key);
});
const config = { ankiAddon: '', cardOrigin: 'https://cards.test' };
vi.stubGlobal('useRuntimeConfig', () => ({ public: config }));
vi.stubGlobal('useNadeshikoSdk', () => ({}));
vi.stubGlobal('useAnkiAddon', useAnkiAddon);
vi.stubGlobal('useKnownAnkiDeck', useKnownAnkiDeck);
vi.stubGlobal('useAnkiDoor', useAnkiDoor);

import Import from './import.vue';
import { useCanAskAnki } from '~/composables/useCanAskAnki';
import { useFilePick } from '~/composables/useFilePick';
import { useLeaveOnSignOut } from '~/composables/useLeaveOnSignOut';

const DAY = 86_400;
const start = Date.UTC(2026, 0, 1) / 1000;
const jpdb = (words: string[]) =>
  new File(
    [
      JSON.stringify({
        cards_vocabulary_jp_en: words.map((spelling, index) => ({
          vid: index + 1,
          spelling,
          reading: 'かな',
          reviews: [{ timestamp: start + index * DAY, grade: 'okay', from_anki: false }],
        })),
        cards_vocabulary_en_jp: [],
        cards_kanji_keyword_char: [],
        cards_kanji_char_keyword: [],
      }),
    ],
    'reviews.json',
  );

/** An Anki with two decks: Japanese words, and one whose word nobody can tell. */
const read = vi.fn(async (_choice: AnkiChoice | null) => ({
  cards: 1,
  answers: 1,
  settings: {
    retention: 0.88,
    learningSteps: [1, 90, 1440],
    relearningSteps: [],
    longestWait: 180,
    weekdayLoad: [0, 1, 1, 1, 1, 1, 0.5],
    fsrs: 6 as const,
    weights: [...usualWeights(6)],
  },
  left: { sentences: 4 },
}));
const liveAnki: OtherApp = {
  source: 'anki',
  overview: {
    noHistory: false,
    noMedia: false,
    decks: [
      { id: '1', name: 'Core', kinds: [{ kind: 'a', notes: 10, fresh: 4, cards: 13, freshCards: 6 }] },
      { id: '2', name: 'Other', kinds: [{ kind: 'b', notes: 5, fresh: 5, cards: 5, freshCards: 5 }] },
    ],
    kinds: [
      {
        id: 'a',
        name: 'Words',
        fields: [{ name: 'Expression', examples: ['犬', '猫'] }],
        guess: 'Expression',
        texts: [
          { name: 'Meaning', examples: ['perro', 'gato'] },
          { name: 'Hint', examples: ['woof'] },
        ],
        meaning: 'Meaning',
      },
      { id: 'b', name: 'Notes', fields: [{ name: 'Front', examples: ['x'] }], guess: null, texts: [], meaning: null },
    ],
  },
  read,
  chunk: async (from) => chunkOf({ cards: [{ word: '犬', state: 'review' }] }, from),
  files: null,
  close: () => {},
};

let server: ReturnType<typeof importServer>;
let ankis: ReturnType<typeof ankiAddonServer>;
let files: ReturnType<typeof ownFilesServer>;
function serve(rules: Parameters<typeof importServer>[0]) {
  server = importServer(rules);
  vi.stubGlobal('$fetch', vi.fn(fetchFrom(ankis, files, server)));
}
let page: VueWrapper;
let router: ReturnType<typeof createRouter>;
const at = (name: string) => page.find(`[data-testid="study-import-${name}"]`);
const heading = () => at('heading').text();
/** Lets the page ask the server until it has finished. */
const settle = async () => {
  await vi.advanceTimersByTimeAsync(20_000);
  await flushPromises();
};

async function visit(address = '/study/import') {
  router = createRouter({
    history: createMemoryHistory(),
    routes: ['/study', '/study/cards', '/study/import', '/study/settings', '/user/sync', '/tools/vocabulary'].map(
      (path) => ({
        path,
        component: { template: '<i />' },
      }),
    ),
  });
  await router.push(address);
  page = mount(Import, {
    attachTo: document.body,
    global: {
      plugins: [router, studyI18nPlugin],
      components: {
        ...studyComponents,
        NuxtLink: RouterLink,
        StudyFilesComing: FilesComing,
        UserAnkiAddonCards: AnkiAddonCards,
      },
      stubs: {
        CommonConfirmModal: {
          props: ['visible'],
          emits: ['confirm', 'cancel'],
          template: '<button v-if="visible" data-testid="study-import-sure" @click="$emit(\'confirm\')" />',
        },
        StudyNav: true,
        StudySelect: true,
        UiBaseIcon: true,
      },
    },
  });
  await settle();
}

async function choose(file: File, next = 'bring') {
  const input = at('file').element as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await at('file').trigger('change');
  // Reading a file does not go by the clock of the test.
  await vi.waitFor(() => {
    if (!at(next).exists() && !at('nothing').exists() && !at('problem').exists()) throw new Error('not yet');
  });
  await flushPromises();
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 200 });
  ankis = ankiAddonServer();
  files = ownFilesServer();
  state = new Map();
  serve({ unknown: ['ぬるぽ'], due: 230 });
  user.isLoggedIn = true;
  settings.value = { started: false };
  read.mockClear();
  anki.connectFailure = null;
  opened = null;
  said.length = 0;
});
afterEach(() => {
  page.unmount();
  vi.useRealTimers();
});

test('from the app to the words, and back out of them', async () => {
  await visit();
  expect(heading()).toBe('Where are your cards?');
  expect(at('back').exists()).toBe(false);
  await at('jpdb').trigger('click');
  await settle();
  expect(router.currentRoute.value.query.from).toBe('jpdb');
  expect(heading()).toBe('Your file from jpdb');

  await choose(jpdb(['犬', '猫', 'ぬるぽ']));
  expect(heading()).toBe('This is what comes in');
  expect(at('words').text()).toBe('2 words');
  expect(at('out').text()).toContain('ぬるぽ');
  expect(at('many').exists()).toBe(false);

  await at('bring').trigger('click');
  await settle();
  expect(heading()).toBe('Your cards are here');
  expect(page.find('.sr-only[role="status"]').text()).toBe('Your cards are here');

  await at('undo').trigger('click');
  expect(server.all()[0]?.status).toBe('done');
  await at('sure').trigger('click');
  await settle();
  expect(server.all()[0]?.status).toBe('undone');
  expect(heading()).toBe(studyI18n.t('study.import.undo.done'));
});

test('the decks of an Anki have a page of their own, where there is an add-on to bring them', async () => {
  await visit();
  expect(at('anki').attributes('href')).toBe('/study/import?from=anki');
  page.unmount();
  config.ankiAddon = '123';
  await visit();
  expect(at('anki').attributes('href')).toBe('/study#anki');
  config.ankiAddon = '';
});

test('a file that is not from an app says so, and the next one is read', async () => {
  await visit('/study/import?from=jpdb');
  await choose(new File(['{"hello":1}'], 'other.json'));
  expect(at('problem').attributes('role')).toBe('alert');
  await choose(jpdb(['犬']));
  expect(at('words').text()).toBe('1 word');
});

test('a file of another app than the one they said is still read', async () => {
  await visit('/study/import?from=jiten');
  await choose(jpdb(['犬']));
  expect(router.currentRoute.value.query.from).toBe('jpdb');
});

test('words they study here already bring the reviews that are missing', async () => {
  serve({ found: { words: 0, merged: 2, reviews: 40 } });
  await visit('/study/import?from=jpdb');
  await choose(jpdb(['犬', '猫']));
  expect(at('words').text()).toBe('40 new reviews');
  expect(page.text()).toContain('2 you already study here');
  await at('bring').trigger('click');
  await settle();
  expect(at('start').exists()).toBe(true);
  expect(page.text()).toContain('40 new reviews');
  await at('more').trigger('click');
  await settle();
  expect(at('recent').text()).toContain('40 new reviews');
});

test('the words that need no card go to My vocabulary, which is a link once they are there', async () => {
  serve({ found: { vocabulary: 3 } });
  await visit('/study/import?from=jpdb');
  await choose(jpdb(['犬', '猫']));
  expect(page.text()).toContain('3 more you know or ignore. They go to your vocabulary, without a card.');
  // Not before they say yes: it would take them out of the import half way.
  expect(at('vocabulary').exists()).toBe(false);
  await at('bring').trigger('click');
  await settle();
  expect(page.text()).toContain('They go to your vocabulary, without a card.');
  expect(at('vocabulary').attributes('href')).toBe('/tools/vocabulary?via=import');
});

test('one that brought no words is remembered by what it did bring', () => {
  const remembered = (found: object, kept: string | null = null) => {
    const one = { id: '1', source: 'anki', status: 'done', createdAt: 0, found, kept } as StudyImport;
    return mount(Recent, {
      props: { imports: [one], busy: false },
      global: { components: studyComponents },
    }).text();
  };
  expect(remembered({ words: 0, reviews: 0, pictures: 1, sounds: 7 })).toContain('· 1 picture');
  expect(remembered({ words: 0, reviews: 0, sounds: 7 })).toContain('· 7 sounds');
  expect(remembered({ words: 0, reviews: 0 })).toContain('· 0 words');
  // A deck of their Anki that stayed only here says which one.
  expect(remembered({ words: 40, reviews: 900 }, 'Mining::Old')).toContain('Anki · Mining › Old');
});

test('a file with nothing new says that all of it is here', async () => {
  serve({ found: { words: 0, merged: 2, reviews: 0 } });
  await visit('/study/import?from=jpdb');
  await choose(jpdb(['犬', '猫']));
  expect(at('nothing').text()).toContain('already have all of this here');
  expect(at('bring').exists()).toBe(false);
});

test('with nothing to bring there is no button to bring it', async () => {
  await visit('/study/import?from=jpdb');
  await choose(jpdb(['ぬるぽ']));
  expect(at('nothing').exists()).toBe(true);
  expect(at('bring').exists()).toBe(false);
  await at('cancel').trigger('click');
  await settle();
  expect(server.all()).toHaveLength(0);
  expect(heading()).toBe('Your file from jpdb');
});

describe('the cards of an Anki', () => {
  const decks = () => page.findAll('.import-choice__deck').map((one) => one.text());
  const ticked = () =>
    page.findAll<HTMLInputElement>('.import-choice__deck input').map(({ element }) => element.checked);
  async function open(overview?: AnkiOverview) {
    if (overview) opened = { ...liveAnki, overview };
    await visit('/study/import?from=anki');
    if (overview) return choose(new File(['PK'], 'deck.apkg'), 'next');
    await at('live').trigger('click');
    await settle();
  }
  const chosen = async () => {
    await at('next').trigger('click');
    await settle();
    return read.mock.calls[0]?.[0];
  };

  test('come all of them, as they are there, unless the reader says otherwise', async () => {
    await open();
    expect(decks()).toEqual(['Core13 cards, 7 studied', 'Other5 cards, 0 studied']);
    // The one with nothing that looks like a word waits to be asked for.
    expect([ticked(), at('next').text()]).toEqual([[true, false], 'Continue with 13 cards']);
    await at('fresh').trigger('click');
    expect(at('next').text()).toBe('Continue with 7 cards');
    // What it means is on the card already.
    expect(page.text()).not.toContain('Where is the meaning');
    expect(await chosen()).toEqual({
      decks: ['1'],
      asInAnki: true,
      fields: { a: 'Expression' },
      meanings: { a: 'Meaning' },
      fresh: false,
    });
  });

  test('can come from a deck without Japanese, and that is no reason to lose any', async () => {
    const other = { id: '3', name: 'Capitals', kinds: [{ kind: 'c', notes: 8, fresh: 1, cards: 16, freshCards: 2 }] };
    const kind = { id: 'c', name: 'Basic', fields: [], guess: null, texts: [], meaning: null };
    const { decks: some, kinds, ...rest } = liveAnki.overview as AnkiOverview;
    await open({ ...rest, decks: [...some, other], kinds: [...kinds, kind] });
    expect([decks().at(-1), ticked()]).toEqual(['Capitals16 cards, 14 studied', [true, false, false]]);
    await page.findAll('.import-choice__deck input')[2]?.setValue(true);
    expect(at('next').text()).toBe('Continue with 29 cards');
    // There is nowhere to look for a word in those.
    expect(page.findAll('[test-id^="study-import-field"]')).toHaveLength(1);
    // Ours are of a word, so they would stay out, and so does their deck.
    await at('as-ours').get('input').trigger('change');
    expect([decks().length, at('next').text()]).toEqual([2, 'Continue with 10 words']);
    expect(page.text()).toContain('1 deck without Japanese words is not shown.');
    expect((await chosen())?.decks).toEqual(['1']);
  });

  test('of an Anki without Japanese come all the same', async () => {
    const kind = { id: 'c', name: 'Basic', fields: [], guess: null, texts: [], meaning: null };
    const only = (id: string, fresh: number) => ({
      id,
      name: `Deck ${id}`,
      kinds: [{ kind: 'c', notes: 8, fresh, cards: 8, freshCards: fresh }],
    });
    await open({ noHistory: false, noMedia: false, decks: [only('1', 8), only('2', 0)], kinds: [kind] });
    expect([ticked(), at('next').text()]).toEqual([[false, true], 'Continue with 8 cards']);
    await at('as-ours').get('input').trigger('change');
    expect(page.get('[role="alert"]').text()).toBe('No Japanese words were found.');
    // There is a way back.
    await at('as-in-anki').get('input').trigger('change');
    expect(at('next').exists()).toBe(true);
  });

  test('that go on as they were are told in cards, before and after they come', async () => {
    serve({ found: { looks: 13, scenes: 9, notes: 2 } });
    await open();
    await at('next').trigger('click');
    await settle();
    expect(at('words').text()).toBe('1 card');
    expect(page.text()).toContain('13 will look as in Anki.');
    // Nothing of what only our own cards have.
    expect(page.text()).not.toMatch(/real scenes|with a note/);
    await at('bring').trigger('click');
    await settle();
    expect(page.text()).toContain('13 will look as in Anki.');
    expect(page.text()).not.toMatch(/real scenes|with a note/);
    await at('more').trigger('click');
    await settle();
    expect(at('recent').text()).toContain('· 1 card');
  });

  test('that are here already can still be given the design they had there', async () => {
    serve({ found: { words: 0, merged: 13, reviews: 0, looks: 13 } });
    await open();
    await at('next').trigger('click');
    await settle();
    expect([at('nothing').exists(), at('bring').exists()]).toEqual([false, true]);
    expect(page.text()).toContain('13 you already study here keep their progress.');
  });
});

test('Anki: only the decks with a known word field are chosen, and the settings only for who begins', async () => {
  await visit('/study/import?from=anki');
  await at('live').trigger('click');
  await settle();
  await at('as-ours').get('input').trigger('change');
  expect(at('next').text()).toContain('10');
  await at('fresh').trigger('click');
  expect(at('next').text()).toContain('6');
  await at('next').trigger('click');
  await settle();
  expect(read.mock.calls[0]?.[0]).toEqual({
    decks: ['1'],
    asInAnki: false,
    fields: { a: 'Expression' },
    meanings: { a: 'Meaning' },
    fresh: false,
  });
  expect(at('settings').attributes('aria-checked')).toBe('true');
  expect(page.text()).toContain('88%');
  expect(page.text()).toContain('1 minute, 1.5 hours, 1 day');
  expect(page.text()).toContain('Longest wait: 180 days · Easy days: Sat, Sun');
  expect(page.text()).toContain('How the dates are worked out: FSRS-6 · Your pace there');

  settings.value = { started: true };
  await flushPromises();
  expect(at('settings').attributes('aria-checked')).toBe('false');
});

describe('what the words of a deck mean', () => {
  /** The two things that are asked of a kind of card. */
  const select = (what: 'field' | 'meaning') => page.findComponent(`[test-id="study-import-${what}-a"]`) as VueWrapper;
  const pick = async (what: 'field' | 'meaning', value: string | null) => {
    select(what).vm.$emit('update:modelValue', value);
    await flushPromises();
  };
  const sent = async () => {
    await at('next').trigger('click');
    await settle();
    return read.mock.calls[0]?.[0]?.meanings;
  };
  beforeEach(async () => {
    await visit('/study/import?from=anki');
    await at('live').trigger('click');
    await settle();
    await at('as-ours').get('input').trigger('change');
  });

  test('is shown before it comes, and can be somewhere else', async () => {
    expect(page.text()).toContain('Where is the meaning in “Words” cards?');
    expect(page.text()).toContain('perro · gato');
    expect(select('meaning').attributes('name')).toBe('Where is the meaning in “Words” cards?');
    await pick('meaning', 'Hint');
    expect(page.text()).toContain('woof');
    expect(await sent()).toEqual({ a: 'Hint' });
  });

  test('can be what our dictionary says', async () => {
    await pick('meaning', null);
    expect(page.text()).not.toContain('perro');
    expect(await sent()).toEqual({});
  });

  test('is not in the field of the word, nor asked for cards that stay', async () => {
    await pick('field', null);
    expect(select('meaning').exists()).toBe(false);
    await pick('field', 'Meaning');
    expect(page.text()).not.toContain('perro · gato');
    expect(await sent()).toEqual({});
  });
});

test('says how many of the words our scenes have, and how many bring a note, before and after they come', async () => {
  serve({ found: { scenes: 2, notes: 1 } });
  await visit('/study/import?from=jpdb');
  await choose(jpdb(['犬', '猫', '鳥']));
  expect(page.text()).toContain('2 have real scenes here, with their picture and sound.');
  expect(page.text()).toContain('1 comes with a note, shown with the answer.');
  await at('bring').trigger('click');
  await settle();
  expect(heading()).toBe('Your cards are here');
  expect(page.text()).toContain('2 have real scenes here, with their picture and sound.');
  expect(page.text()).toContain('1 comes with a note, shown with the answer.');
});

test('says which words come back after they were deleted', async () => {
  serve({ found: { words: 0, back: 2 } });
  await visit('/study/import?from=jpdb');
  await choose(jpdb(['犬', '猫']));
  expect(at('nothing').exists()).toBe(false);
  expect(page.text()).toContain('2 you had deleted come back with their progress.');
  await at('bring').trigger('click');
  await settle();
  expect(page.text()).toContain('2 you had deleted come back with their progress.');
  await at('more').trigger('click');
  await settle();
  expect(at('recent').text()).toContain('· 2 words');
});

test('a file can bring only what the words here mean', async () => {
  serve({ found: { words: 0, merged: 2, reviews: 0, texts: 3 } });
  await visit('/study/import?from=jpdb');
  await choose(jpdb(['犬', '猫']));
  expect(at('nothing').exists()).toBe(false);
  // Nothing of the file goes with their own history.
  expect(page.text()).toContain('2 you already study here keep their progress.');
  expect(page.text()).toContain('3 meanings and notes you were missing.');
  await at('bring').trigger('click');
  await settle();
  expect(page.text()).toContain('3 meanings and notes you were missing.');
  await at('more').trigger('click');
  await settle();
  expect(at('recent').text()).toContain('· 3 meanings and notes');
});

test.each([
  ['unreachable', null, 'Anki did not answer', '2055492159'],
  ['permission_denied', { permission: 'denied' }, 'waiting for you', `take ${window.location.origin} out of`],
  ['key', { permission: 'granted', requireApikey: true }, 'asks for a key', 'apiKey'],
])('when Anki cannot be read, says what to do and offers the file: %s', async (failure, result, title, remedy) => {
  anki.connectFailure = failure;
  anki.executeAction.mockResolvedValueOnce(result && { result, error: null });
  await visit('/study/import?from=anki');
  await at('live').trigger('click');
  await settle();
  expect(at('problem').attributes('role')).toBe('alert');
  expect(at('problem').text()).toContain(title);
  expect(at('problem').text()).toContain(remedy);
  const chooser = vi.spyOn(at('file').element as HTMLInputElement, 'click');
  await at('use-file').trigger('click');
  expect(chooser).toHaveBeenCalled();
});

test('a file without its history says so before anything is sent', async () => {
  const overview = liveAnki.overview as AnkiOverview;
  opened = { ...liveAnki, overview: { ...overview, noHistory: true } };
  await visit('/study/import?from=anki');
  await choose(new File(['PK'], 'deck.apkg'), 'next');
  expect(at('no-history').text()).toContain('Include scheduling information');
  expect(page.find('.sr-only[role="status"]').text()).toContain('Include scheduling information');
  expect(server.all()).toHaveLength(0);

  await at('next').trigger('click');
  await settle();
  // The words of this one do come without a review.
  expect(at('reviews').text()).toBe('with no reviews');
});

test('a deck that they downloaded comes in by the same way as one of theirs', async () => {
  await visit();
  expect(at('anki').text()).toContain('or one you downloaded');
  // An address of when it had a page of its own.
  await visit('/study/import?from=anki&deck=downloaded');
  expect(heading()).toBe('Your file from Anki');
  expect(page.text()).toContain('A deck you downloaded, like the ones on AnkiWeb, works just as it is.');
  // Who downloaded it did not save it with any steps.
  await choose(new File(['a book'], 'other.pdf'), 'problem');
  expect(at('problem').text()).toBe('This is not an Anki deck. Choose an .apkg or .colpkg file.');
});

test('one that was taken back is not in the list any more', async () => {
  await visit('/study/import?from=jpdb');
  await choose(jpdb(['犬', '猫']));
  await at('bring').trigger('click');
  await settle();
  await at('more').trigger('click');
  await settle();
  await at('recent').get('button').trigger('click');
  await at('sure').trigger('click');
  await settle();
  expect(server.all()[0]?.status).toBe('undone');
  expect(at('recent').exists()).toBe(false);
  expect(said).toEqual([studyI18n.t('study.import.undo.done')]);
});

describe('the pictures and sounds of a deck', () => {
  /** What the file has, once its cards say which ones they want. */
  const media = (): OwnFiles => ({
    here: async (missing) => missing,
    pack: vi.fn(async (wanted: MissingFile[], reader: number) => {
      const line = JSON.stringify({ reader, files: wanted.map(([card, file]) => [card, file, 9]) });
      return { count: wanted.length, body: new Blob([line, '\n', '123456789'.repeat(wanted.length)]) };
    }),
    close: vi.fn(),
  });
  let inFile: OwnFiles;
  async function look(found: NonNullable<Parameters<typeof importServer>[0]>['found']) {
    inFile = media();
    opened = { ...liveAnki, files: () => inFile };
    serve({ found });
    await visit('/study/import?from=anki');
    await choose(new File(['PK'], 'deck.apkg'), 'next');
    await at('next').trigger('click');
    await settle();
  }
  beforeEach(() => {
    files.missing = [
      [1, 0, 'cat.jpg', 9],
      [1, 1, 'cat.mp3', 9],
    ];
  });

  test('come after its words, while the reader goes on', async () => {
    await look({ words: 1, pictures: 1, sounds: 1, bytes: 5_242_880 });
    const row = page.get('.study-line').text();
    expect(row).toContain('Bring their pictures and sounds');
    expect(row).toContain('1 picture · 1 sound · 5 MB');
    expect(at('media').attributes('aria-checked')).toBe('true');
    await at('bring').trigger('click');
    await vi.waitFor(() => expect(page.text()).toContain('keep this tab open'));
    await settle();
    expect(heading()).toBe('Your cards are here');
    await vi.waitFor(() => expect(files.kept.size).toBe(2));
    await settle();
    expect(page.text()).not.toContain('keep this tab open');
    expect(at('missing').exists()).toBe(false);
    expect(inFile.close).toHaveBeenCalled();
  });

  test('stay out when the reader does not want them', async () => {
    await look({ words: 1, pictures: 1, sounds: 1 });
    await at('media').trigger('click');
    await at('bring').trigger('click');
    await settle();
    expect(heading()).toBe('Your cards are here');
    expect([files.kept.size, vi.mocked(inFile.close).mock.calls.length]).toEqual([0, 1]);
  });

  test('are enough for a file whose words are all here', async () => {
    await look({ words: 0, merged: 1, reviews: 0, pictures: 0, sounds: 2, bytes: 6_000_000_000 });
    expect(at('nothing').exists()).toBe(false);
    expect(page.text()).toContain('Up to 5 GB fits');
    await at('bring').trigger('click');
    await settle();
    await vi.waitFor(() => expect(files.kept.size).toBe(2));
  });

  test('cannot come from a file that was made without them, which says so first', async () => {
    opened = { ...liveAnki, overview: { ...(liveAnki.overview as AnkiOverview), noMedia: true } };
    await visit('/study/import?from=anki');
    await choose(new File(['PK'], 'deck.apkg'), 'next');
    expect(at('no-media').text()).toContain('Include media');
  });

  test('that never came are asked for again', async () => {
    await visit('/study/import');
    expect(at('missing').text()).toContain('2 pictures and sounds of your cards have not come');
  });
});

test('going back while choosing leaves the file', async () => {
  await visit('/study/import');
  await router.push('/study/import?from=anki');
  await flushPromises();
  await at('live').trigger('click');
  await settle();
  router.back();
  await settle();
  expect(heading()).toBe('Where are your cards?');
});

test('one that stopped half way can go on, or be undone', async () => {
  await visit('/study/import?from=jpdb');
  await choose(jpdb(['犬']));
  await at('bring').trigger('click');
  Object.assign(server.all()[0] ?? {}, { status: 'failed', error: 'failed' });
  await settle();
  expect(at('undo').exists()).toBe(true);
  await at('go-on').trigger('click');
  await settle();
  expect(heading()).toBe('Your cards are here');
});

test('signing out goes back to the study page', async () => {
  await visit();
  user.isLoggedIn = false;
  await flushPromises();
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/study'));
});

/** What their Anki does when it opens and finds the wish. */
async function openAnki(words: string[]) {
  const { import: started } = await server.fetch('/v1/user/study/imports', {
    method: 'POST',
    body: { source: 'anki', cards: words.length },
  });
  ankis.links = ankis.links.map((link) => ({
    ...link,
    history: link.history && { ...link.history, import: started.id },
  }));
  const send = (from: number, some: string[]) =>
    server.fetch(`/v1/user/study/imports/${started.id}/cards`, {
      method: 'POST',
      body: { from, cards: some.map((word) => ({ word, state: 'review', reviews: [[start * 1000, 3, 1, 0]] })) },
    });
  return {
    half: () => send(0, words.slice(0, words.length / 2)),
    rest: async () => {
      await send(0, words);
      await server.fetch(`/v1/user/study/imports/${started.id}/check`, { method: 'POST' });
      ankis.links = ankis.links.map((link) => ({ ...link, history: null }));
    },
  };
}

describe('with their Anki connected', () => {
  const ask = async () => {
    const deck = page.findAll('[data-testid="anki-cards-deck"]')[1];
    await deck?.setValue(true);
    await at('addon-ask').trigger('click');
    await settle();
  };

  test('is not a file, which is only a copy: the page says so, and how to use both at once', async () => {
    const copy = () => page.find('[data-testid="study-import-copy"]');
    await visit('/study/import?from=anki');
    expect(copy().text()).toContain('your deck in Anki does not change, and what you review here does not go into it');
    // There is nowhere to get the add-on yet.
    expect(copy().find('a').exists()).toBe(false);
    page.unmount();
    state = new Map();
    config.ankiAddon = '123';
    await visit('/study/import?from=anki');
    expect(copy().get('a').attributes('href')).toBe('/study#anki');
    config.ankiAddon = '';
    page.unmount();
    await visit('/study/import?from=jiten');
    expect(copy().exists()).toBe(false);
  });

  test('is not offered while no Anki has told what it has', async () => {
    ankis.links = [ankiLink({ collection: null })];
    await visit('/study/import?from=anki');
    expect(at('addon').exists()).toBe(false);
    expect(at('file').exists()).toBe(true);
  });

  test('asks it for a deck, waits for it, and shows what came', async () => {
    ankis.links = [ankiLink()];
    await visit('/study/import?from=anki');
    expect(heading()).toBe('Your cards');
    expect(at('addon-ask').attributes('disabled')).toBeDefined();
    await ask();
    expect(ankis.links[0]?.history).toEqual({
      decksQuery: 'deck:"Mining"',
      wordField: 'Expression',
      readingField: 'ExpressionReading',
      import: null,
    });
    expect(heading()).toBe('Waiting for Anki to send your history');
    expect(at('file').exists()).toBe(false);
    expect(at('progress').attributes('value')).toBeUndefined();

    const sending = await openAnki(['犬', '猫', '鳥', '馬']);
    await sending.half();
    await settle();
    // It is not one that was cut short: it is on its way.
    expect(at('halfway').exists()).toBe(false);
    expect(at('progress').attributes('value')).toBe('0.5');

    await sending.rest();
    await settle();
    expect(at('words').text()).toBe('4 words');
    await at('bring').trigger('click');
    await settle();
    expect(heading()).toBe('Your cards are here');
  });

  test('they can change their mind, and what had arrived goes away', async () => {
    ankis.links = [ankiLink()];
    await visit('/study/import?from=anki');
    await ask();
    await at('forget').trigger('click');
    await settle();
    expect(ankis.links[0]?.history).toBeNull();
    expect(at('addon-ask').exists()).toBe(true);
  });

  test('coming back later finds it waiting, from the list of apps too, and the others can still be used', async () => {
    const history = { decksQuery: 'deck:"Mining"', wordField: 'Expression', readingField: null, import: null };
    ankis.links = [ankiLink({ history })];
    await visit();
    await at('expected').find('a').trigger('click');
    await settle();
    expect(heading()).toBe('Waiting for Anki to send your history');
    await at('back').trigger('click');
    await settle();
    await at('jpdb').trigger('click');
    await settle();
    await choose(jpdb(['犬']));
    expect(at('words').text()).toBe('1 word');
  });

  test('does not ask while nobody looks', async () => {
    const history = { decksQuery: 'deck:"Mining"', wordField: 'Expression', readingField: null, import: null };
    ankis.links = [ankiLink({ history })];
    await visit('/study/import?from=anki');
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const asked = ankis.seen.length;
    await settle();
    expect(ankis.seen).toHaveLength(asked);
    hidden.mockRestore();
    await settle();
    expect(ankis.seen.length).toBeGreaterThan(asked);
  });

  test('says it when it found nothing in those decks', async () => {
    ankis.links = [ankiLink()];
    await visit('/study/import?from=anki');
    await ask();
    await (await openAnki([])).rest();
    await settle();
    expect(at('nothing').exists()).toBe(true);
    expect(at('bring').exists()).toBe(false);
  });
});
