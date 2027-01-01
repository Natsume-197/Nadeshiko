// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import { type StudyPace, USUAL_PACE } from '@brigadasos/nadeshiko-shared/studyPace';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { computed, defineComponent, h, markRaw, nextTick, reactive, ref } from 'vue';
import { importedByNuxt, studyComponents, studyStubs } from '../../../../test/study-components';
import { NOON, reviewSchedule, settings, studyCard, studyDeck, summary } from '../../../../test/study-fixtures';
import { studyI18n, studyI18nPlugin } from '../../../../test/study-i18n';
import * as catchUpPaces from '~/composables/useCatchUpPaces';
import * as daysAhead from '~/composables/useDaysAhead';
import * as ownWays from '~/composables/useOwnWays';
import * as paceItems from '~/composables/usePaceItems';
import * as sourceChoices from '~/composables/useSourceChoices';
import * as studyChoices from '~/composables/useStudyChoices';
import * as studyDevice from '~/composables/useStudyDevice';
import * as cardDictionaries from '~/composables/useCardDictionaries';
import * as cardProfiles from '~/composables/useCardProfiles';
import * as studyFace from '~/composables/useStudyFace';
import * as studyRounds from '~/composables/useStudyRounds';
import * as studyView from '~/composables/useStudyView';
import type { DeckSettings, StudyOptions, StudySettings, StudySettingsPatch, StudySummary } from '~/utils/study';
import { type Deck, decksOf } from '~/utils/studyDecks';
import { CARD_PARTS, type CardPart } from '~/utils/studyCardParts';
import type { SettingPart } from '~/utils/studySettingParts';
import Groups from './Groups.vue';
import Windows from './Windows.vue';

vi.mock('~/utils/apiError', async (original) => ({
  ...(await original<typeof import('~/utils/apiError')>()),
  handleApiError: vi.fn(),
}));
vi.mock('~/utils/posthogClient', () => ({ posthog: { capture: vi.fn() } }));
vi.mock('~/utils/study', async (original) => ({
  ...(await original<typeof import('~/utils/study')>()),
  deviceTimeZone: () => 'Europe/Madrid',
}));
// Room for a card of 390 pixels at half its size.
vi.mock('@vueuse/core', async (original) => ({
  ...(await original<typeof import('@vueuse/core')>()),
  useElementSize: () => ({ width: ref(195), height: ref(300) }),
}));
importedByNuxt(catchUpPaces, daysAhead, ownWays, paceItems, sourceChoices, studyChoices, studyDevice);
importedByNuxt(cardDictionaries, cardProfiles, studyFace, studyRounds, studyView);
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({
  formatNumber: (value: number) => value.toLocaleString('en'),
  formatPercent: (part: number) => `${Math.round(part * 100)}%`,
  formatDate: (at: number) => new Date(at).toISOString().slice(0, 10),
  formatRelativeTime: () => '2 hours ago',
}));
const newDeck = ref(null);
vi.stubGlobal('useNewDeck', () => newDeck);
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('userStore', () => ({ userId: '7' }));
/** The reader's dictionaries, in the order of the search. */
const dictionary = (id: number, more: object = {}) => ({
  stackId: `custom:${id}`,
  title: `Dictionary ${id}`,
  enabled: true,
  hasTerms: true,
  ...more,
});
let uploaded: object[] = [];
vi.stubGlobal('useNadeshikoSdk', () => ({
  listUserDictionaries: async () => ({ dictionaries: uploaded, builtin: { id: 'jmdict', enabled: true, position: 1 } }),
}));
vi.stubGlobal('usePhone', () => ref(false));
vi.stubGlobal('useIsDark', () => ref(true));
const push = vi.fn();
vi.stubGlobal('useRouter', () => ({ push }));
vi.stubGlobal('useMediaName', () => ({ mediaName: (media: { nameEn: string }) => media.nameEn }));
vi.stubGlobal('useContentRating', () => ({ shouldBlur: () => false }));
vi.stubGlobal('useTranslationVisibility', () => ({ englishMode: ref('show'), spanishMode: ref('show') }));
vi.stubGlobal('useTranslationLanguages', () => ({ languages: ref(['EN']), dictionaryGlossLanguages: ref(['en']) }));

/** The designs of the community. */
let offered: string[] = [];
vi.stubGlobal('useCardTemplates', () => ({
  offered,
  folder: (id: string) => `https://cards.test/${id}/`,
  templateOf: (id: string) => (offered.includes(id) ? id : null),
}));

/** What this device has: a screen for the finger, a mouse. */
let has: string[] = [];
vi.stubGlobal('matchMedia', (query: string) => ({ matches: has.some((one) => query.includes(one)) }));

/** The reader's Anki and what their cards brought from it. */
const addon = reactive({
  known: null as object | null,
  links: [] as object[],
  options: { words: true, reviews: true },
});
const askAnki = { ensure: vi.fn(), load: vi.fn(async () => true), setOption: vi.fn(), disconnect: vi.fn() };
let place = '';
const waitingNotes = ref<object[]>([]);
vi.stubGlobal('useAnkiAddon', () => ({
  ...askAnki,
  place,
  known: computed(() => addon.known),
  links: computed(() => addon.links),
  isLinked: computed(() => addon.links.length > 0),
  waiting: waitingNotes,
  options: computed(() => addon.options),
}));
const inAnki = ref<{ on: boolean; there: number; waiting: number; lacking: number } | null>(null);
const isTooOld = ref(false);
const wordsInAnki = { turn: vi.fn(), keepUp: vi.fn() };
vi.stubGlobal('useAnkiOwn', () => ({ state: inAnki, busy: ref(false), isTooOld, ...wordsInAnki }));
const here = ref<{ files: number; bytes: number; limit: number } | null>(null);
const ownFiles = { load: vi.fn(), remove: vi.fn() };
vi.stubGlobal('useStudyFiles', () => ({ here, sending: ref(null), ...ownFiles }));

const said: Array<{ message: string; action?: string; run?: () => unknown }> = [];
vi.stubGlobal('useActionToast', () => (message: string, action?: string, run?: () => unknown) => {
  said.push({ message, action, run });
});

/** What the server gets, and what it answers. */
let sent: Array<[string, unknown]>;
let answers: Record<string, () => unknown>;
vi.stubGlobal('$fetch', async (url: string, { method = 'GET', body = null as unknown } = {}) => {
  const call = `${method} ${url.replace('/v1/user/study/', '')}`;
  sent.push([call, body]);
  return answers[call]?.();
});

/** The file that is being made, if any. */
const files = markRaw({
  working: ref<'anki' | 'csv' | 'json' | null>(null),
  ready: ref<'anki' | 'csv' | 'json' | null>(null),
  failed: ref<'anki' | 'csv' | 'json' | null>(null),
  words: ref(0),
  total: ref(0),
  missing: ref(0),
  left: ref(0),
  save: vi.fn(),
  cancel: vi.fn(),
});

/** The answers there are to work their pace out from, and whether that goes on now. */
const memory = markRaw({ answers: ref<number | null>(null), working: ref(false), workOut: vi.fn() });

/** A card in a design of the community. */
const Design = defineComponent({
  props: ['template'],
  emits: ['failed'],
  template: '<div class="design">{{ template }}</div>',
});
const global = {
  plugins: [studyI18nPlugin],
  components: studyComponents,
  stubs: {
    ...studyStubs,
    StudyDecksInStep: true,
    StudyAnkiSteps: { template: '<ol />' },
    StudyTemplateFrame: Design,
    CommonConfirmModal: {
      props: ['visible', 'description'],
      emits: ['confirm'],
      template: '<div v-if="visible" data-testid="sure">{{ description }}<button @click="$emit(\'confirm\')" /></div>',
    },
  },
};
enableAutoUnmount(afterEach);
beforeEach(() => {
  offered = [];
  has = ['fine', '641px'];
  Object.assign(addon, { known: null, links: [] });
  place = '';
  waitingNotes.value = [];
  inAnki.value = null;
  isTooOld.value = false;
  here.value = null;
  said.length = 0;
  sent = [];
  answers = {};
  for (const one of [files.working, files.ready, files.failed]) one.value = null;
  files.missing.value = 0;
  Object.assign(memory.answers, { value: null });
  memory.working.value = false;
  vi.clearAllMocks();
});

const at = (page: VueWrapper, id: string) => page.find(`[data-testid="${id}"]`);
const read = (page: VueWrapper, id: string) => at(page, id).text().replace(/\s+/g, ' ');
/** As a reader does it: chosen by what it says, typed, or pressed. */
async function change(page: VueWrapper, id: string, to: string | null): Promise<void> {
  const control = at(page, id);
  const isStepper = control.element.tagName === 'FIELDSET';
  const tile = control.findAll('label').find((label) => label.text() === to);
  if (to === null) await control.trigger('click');
  else if (tile) await tile.get('input').setValue();
  else await (isStepper ? control.get('input') : control).setValue(to);
}
const saved = (page: VueWrapper) => (page.emitted('save') ?? []).map(([patch]) => patch);
const withOptions = (options: Partial<StudyOptions>, more: Partial<StudySettings> = {}) =>
  settings({ ...more, options: options as StudyOptions });

describe('the page', () => {
  /** With the decks that have something their own way. */
  function render(
    now: StudySettings = settings(),
    {
      decks = [] as Deck[],
      decksWith = (_: keyof DeckSettings): Deck[] => [],
      open = vi.fn(),
      pace = undefined as StudyPace | undefined,
    } = {},
  ) {
    const Page = defineComponent({
      props: ['settings'],
      emits: ['save', 'open'],
      setup(props, { emit }) {
        ownWays.provideOwnWays({ decksWith, open });
        return () =>
          h(Groups, {
            settings: props.settings,
            decks,
            files: files as never,
            memory,
            pace,
            onSave: (patch) => emit('save', patch),
            onOpen: (part) => emit('open', part),
          });
      },
    });
    const stubs = { ...global.stubs, StudySettingsReminder: true, StudySettingsOffline: true };
    return mount(Page, { props: { settings: now }, global: { ...global, stubs }, attachTo: document.body });
  }

  test.each<[string, string | null, object]>([
    ['study-set-new', '15', { newPerDay: 15 }],
    ['study-set-max', '100', { options: { maxReviews: 100 } }],
    ['study-set-pause', 'Over 100', { options: { pauseNewAbove: 100 } }],
    ['study-set-pause', "If they don't fit in the day", { options: { pauseNewAbove: 'day' } }],
    ['study-set-steps', '1m 10m', { options: { learningSteps: [1, 10] } }],
    ['study-set-relearning', '1d', { options: { relearningSteps: [1440] } }],
    ['study-set-new-order', 'Most common first', { options: { newOrder: 'common' } }],
    ['study-set-new-place', 'Before the reviews', { options: { newPlace: 'first' } }],
    ['study-set-order', 'Hardest first', { options: { order: 'hardest' } }],
    ['study-set-paused-wait', null, { options: { pausedWait: true } }],
    ['study-set-fsrs', 'FSRS-6', { options: { fsrs: 6 } }],
    ['study-set-memory', null, { options: { autoFit: false } }],
    ['study-set-buttons-4', null, { options: { buttons: 4 } }],
    ['study-set-waits', null, { options: { waits: false } }],
    ['study-set-clock', null, { options: { clock: true } }],
    ['study-set-swipe', null, { options: { swipe: false } }],
    ['study-set-swipe-mouse', null, { options: { swipeMouse: true } }],
    ['study-set-swipe-left', 'Knew it', { options: { swipeLeft: 'good' } }],
    ['study-set-swipe-right', 'Nothing', { options: { swipeRight: 'none' } }],
    ['study-set-vibrate', null, { options: { vibrate: true } }],
    ['study-set-calendar', null, { options: { calendar: false } }],
    ['study-set-forecast', null, { options: { forecast: false } }],
    ['study-set-day-start', '2:00 AM', { dayStartHour: 2 }],
    ['study-set-zone', 'Asia/Tokyo', { options: { autoTimeZone: false }, timeZone: 'Asia/Tokyo' }],
  ])('%s with %s is saved at once, and nothing else with it', async (id, to, patch) => {
    Object.defineProperty(navigator, 'vibrate', { value: () => true, configurable: true });
    has = ['coarse', 'fine'];
    const page = render();
    await nextTick();
    await change(page, id, to);
    expect(saved(page)).toEqual([patch]);
  });

  describe('the dates that fit their memory', () => {
    const weights = [...usualWeights(6)].map((one) => one + 0.01);
    const own = (weightsFrom: StudySettings['weightsFrom'], more: Partial<StudySettings> = {}) =>
      settings({ weights, weightsFrom, weightsAt: NOON, ...more });
    /** What it says, and whether it can be worked out now. The button is there in any case. */
    const line = (now: StudySettings, answers: number | null) => {
      memory.answers.value = answers;
      const page = render(now);
      return [read(page, 'study-memory-state'), !(at(page, 'study-memory-now').element as HTMLButtonElement).disabled];
    };
    const later = NOON + 60_000;

    test.each<[string, StudySettings, number, string]>([
      ['with none yet', settings(), 0, '0 of 400 answers so far'],
      ['with almost enough', settings(), 399, '399 of 400 answers so far'],
      [
        'checked, and many gone since then',
        settings({ weightsReviews: 1240, weightsLookedAt: NOON }),
        120,
        '120 of 400 answers so far',
      ],
      ['of an import with few', own('import'), 120, 'From the other app, since 2026-03-10 · 120 of 400 answers so far'],
    ])('%s: the button is locked, and it says why', (_which, now, answers, text) => {
      expect(line(now, answers)).toEqual([text, false]);
    });

    test.each<[string, StudySettings, number, string]>([
      ['with just enough', settings(), 400, '400 answers so far'],
      [
        'checked, and none better',
        settings({ weightsReviews: 1240, weightsLookedAt: NOON }),
        1300,
        'Checked with 1,240 answers: the one you have suits you best',
      ],
      [
        'worked out',
        own('fit', { weightsReviews: 1240, weightsLookedAt: NOON }),
        1240,
        'Worked out on 2026-03-10 from 1,240 answers',
      ],
      ['of an import', own('import'), 1240, 'From the other app, since 2026-03-10'],
      ['typed by hand', own('hand'), 1240, 'You set it on 2026-03-10'],
      [
        'typed by hand, and none better',
        own('hand', { weightsReviews: 1240, weightsLookedAt: later }),
        1240,
        'Checked with 1,240 answers: the one you have suits you best',
      ],
    ])('%s: it says so, and it can be worked out now', (_which, now, answers, text) => {
      expect(line(now, answers)).toEqual([text, true]);
      // It is asked for in the same way by whoever does not have it done by itself.
      expect(line({ ...now, options: { ...now.options, autoFit: false } }, answers)).toEqual([text, true]);
    });

    test('until it is known how many answers there are, it says what it can', () => {
      expect(line(settings(), null)).toEqual(['', false]);
      expect(line(own('hand'), null)).toEqual(['You set it on 2026-03-10', false]);
    });

    test('it is worked out with a press, and says so meanwhile', async () => {
      memory.answers.value = 1240;
      const page = render();
      const button = at(page, 'study-memory-now');
      (button.element as HTMLElement).focus();
      await button.trigger('click');
      expect(memory.workOut).toHaveBeenCalledOnce();
      // The button is locked meanwhile, and who was on it goes to what it says.
      expect(document.activeElement).toBe(at(page, 'study-memory-state').element);

      memory.working.value = true;
      await nextTick();
      expect([read(page, 'study-memory-state'), button.attributes()]).toEqual([
        'Working it out…',
        expect.objectContaining({ disabled: '' }),
      ]);
      expect(at(page, 'study-memory-state').attributes('role')).toBe('status');
    });
  });

  test('a number is typed from nothing where a name was chosen', async () => {
    const page = render(withOptions({ pauseNewAbove: 'day' }));
    const names = () =>
      at(page, 'study-set-pause')
        .findAll('option')
        .map((one) => one.text());
    expect(names()).toEqual(['Never', "If they don't fit in the day", 'Over 50', 'Over 100', 'Over 200', 'Other…']);
    await change(page, 'study-set-pause', 'Other…');
    const field = at(page, 'study-set-pause-other');
    expect([(field.element as HTMLInputElement).value, field.attributes('inputmode')]).toEqual(['', 'numeric']);
    await change(page, 'study-set-pause-other', '80');
    expect(saved(page)).toEqual([{ options: { pauseNewAbove: 80 } }]);
  });

  test('another number than the usual ones is typed, and stays as one of them', async () => {
    const page = render();
    await change(page, 'study-set-max', 'Other…');
    await change(page, 'study-set-max-other', '1.250');
    expect(saved(page)).toEqual([{ options: { maxReviews: 1250 } }]);
    await page.setProps({ settings: withOptions({ maxReviews: 1250 }) });
    expect(
      at(page, 'study-set-max')
        .findAll('option')
        .map((one) => one.text()),
    ).toEqual(['All', '50', '100', '200', '300', '1,250', 'Other…']);
  });

  test.each([
    ['5 20m', '5 20 x'],
    ['1 2 3 4 5 6 7', '0.05'],
  ])('steps that cannot be, such as "%s", are not taken', async (first, second) => {
    const page = render();
    await change(page, 'study-set-steps', 'Other…');
    for (const typed of [first, second]) {
      await change(page, 'study-set-steps-other', typed);
      expect(at(page, 'study-set-steps-other').attributes('aria-invalid')).toBe('true');
    }
    expect(saved(page)).toEqual([]);
    await change(page, 'study-set-steps-other', '5, 20');
    expect(saved(page)).toEqual([{ options: { learningSteps: [5, 20] } }]);
  });

  test('the goal follows the finger with what it comes to, and is saved when it lets go', async () => {
    const page = render(settings(), { decks: decksOf({ decks: [studyDeck()] }, []) });
    const slider = at(page, 'study-set-retention');
    const ahead = () => Number(/\d+/.exec(at(page, 'study-set-ahead').text())?.[0]);
    const usual = ahead();
    (slider.element as HTMLInputElement).value = '95';
    await slider.trigger('input');
    expect(slider.attributes('aria-valuetext')).toBe('95%');
    expect(ahead()).toBeGreaterThan(usual);
    expect(saved(page)).toEqual([]);
    await slider.trigger('change');
    expect(saved(page)).toEqual([{ retention: 0.95 }]);
    // One that could not be saved goes back.
    await page.setProps({ settings: settings({ retention: 0.85 }) });
    expect(slider.attributes('aria-valuetext')).toBe('85%');
  });

  test('without new words there is nothing to say of the days ahead', () => {
    expect(at(render(settings({ newPerDay: 0 })), 'study-set-ahead').exists()).toBe(false);
  });

  describe('other goals beside the one they have', () => {
    const decksWith = (...all: DeckSettings[]) =>
      decksOf({ decks: all.map((own, i) => studyDeck({ id: i + 1, settings: own })) }, []);
    /** Once what each one comes to is there. */
    async function compare(...asked: Parameters<typeof render>) {
      const page = render(...asked);
      await change(page, 'study-set-compare', null);
      await vi.waitFor(() => expect(page.find('.nd-study-bone').exists()).toBe(false));
      return page;
    }
    const rows = (page: VueWrapper) =>
      page.findAll('[data-testid="study-goals"] tbody tr').map((row) => {
        const [goal = '', reviews, time, recall] = row.findAll('th, td').map((cell) => cell.text());
        return {
          goal,
          reviews: Number(reviews),
          time: Number.parseInt(time ?? '', 10),
          recall: Number.parseInt(recall ?? '', 10),
        };
      });
    const control = (page: VueWrapper) => at(page, 'study-set-retention').attributes('aria-valuetext');
    const marked = (page: VueWrapper) =>
      page.findAll<HTMLInputElement>('[data-testid="study-goals"] input').filter((one) => one.element.checked);

    test('are seen when they ask, with what each one comes to and theirs marked', async () => {
      const page = await compare(settings({ retention: 0.87 }), { decks: decksWith({}) });
      expect(at(page, 'study-set-compare').attributes('aria-expanded')).toBe('true');
      const all = rows(page);
      expect(all.map(({ goal }) => goal)).toEqual(['75%', '80%', '85%', '87%Current', '88%', '90%', '92%', '95%']);
      // Each goal asks for more than the one before, and gives more.
      for (const key of ['reviews', 'time', 'recall'] as const) {
        const values = all.map((row) => row[key]);
        expect(values).toEqual(values.toSorted((a, b) => a - b));
        expect(values.at(-1)).toBeGreaterThan(values[0] as number);
      }
      expect(read(page, 'study-set-ahead')).toBe(`About ${all[3]?.reviews} reviews a day`);
      expect(read(page, 'study-goals-about')).toContain('A day three months from now, with 10 new words a day.');
    });

    test('say that they give more than the goal only while it is so', async () => {
      const says = async (now: StudySettings) => read(await compare(now), 'study-goals-about');
      expect(await says(settings())).toContain('You’d remember more than the goal');
      // No word comes back before a day, so the highest one does not.
      expect(await says(withOptions({ fsrs: 7 }, { retention: 0.97 }))).not.toContain('more than the goal');
    });

    test('move the control when one is chosen, and only change it for good when they save it', async () => {
      const page = await compare();
      expect(marked(page).map((one) => one.attributes('value'))).toEqual(['90']);
      expect(at(page, 'study-goals-save').attributes('disabled')).toBeDefined();

      await at(page, 'study-goal-95').trigger('click');
      expect(control(page)).toBe('95%');
      expect(marked(page).map((one) => one.attributes('value'))).toEqual(['95']);
      expect(read(page, 'study-set-ahead')).toBe(`About ${rows(page).at(-1)?.reviews} reviews a day`);
      expect(saved(page)).toEqual([]);
      // What is not saved goes when the table does.
      await change(page, 'study-set-compare', null);
      expect(at(page, 'study-goals').exists()).toBe(false);
      expect(control(page)).toBe('90%');

      await change(page, 'study-set-compare', null);
      await at(page, 'study-goal-85').get('input').setValue();
      expect(control(page)).toBe('85%');
      await change(page, 'study-goals-save', null);
      expect(saved(page)).toEqual([{ retention: 0.85 }]);
      await page.setProps({ settings: settings({ retention: 0.85 }) });
      expect(read(page, 'study-goal-85')).toContain('Current');
      expect(at(page, 'study-goals-save').attributes('disabled')).toBeDefined();
    });

    test('go by the new words, the limits and the pace of the reader', async () => {
      const usual = rows(await compare());
      const slow = rows(await compare(settings(), { pace: { ...USUAL_PACE, review: 30, fresh: 60 } }));
      expect(slow.map(({ reviews }) => reviews)).toEqual(usual.map(({ reviews }) => reviews));
      expect(slow[0]?.time).toBeGreaterThan(usual[0]?.time as number);
      // Hours go with their minutes, and no number is parted from its unit where there is little room.
      const slower = await compare(settings(), { pace: { ...USUAL_PACE, review: 60 } });
      expect(at(slower, 'study-goal-95').text()).toMatch(/\d\u00a0hr \d+\u00a0min/);

      const limit = usual[4]?.reviews as number;
      const page = await compare(withOptions({ maxReviews: limit }));
      const limited = rows(page);
      expect(limited.map(({ reviews }) => reviews)).toEqual(usual.map(({ reviews }) => Math.min(reviews, limit)));
      expect(limited[6]?.recall).toBeLessThan(usual[6]?.recall as number);
      expect(read(page, 'study-goals-about')).toContain('From 92% up, not all the reviews fit in your daily limit');

      // They change with the page open, and the ones of a deck count too.
      await page.setProps({ settings: settings({ newPerDay: 20 }) });
      await vi.waitFor(() => expect(page.find('.is-old').exists()).toBe(false));
      expect(rows(page)[0]?.reviews).toBeGreaterThan(usual[0]?.reviews as number);
      expect(read(page, 'study-goals-about')).toContain('with 20 new words a day');
      const few = await compare(settings(), { decks: decksWith({ newPerDay: 1 }) });
      expect(read(few, 'study-goals-about')).toContain('with 1 new word a day');
    });

    test('are not offered when they would all be the same', () => {
      const offers = (...asked: Parameters<typeof render>) => at(render(...asked), 'study-set-compare').exists();
      expect(offers()).toBe(true);
      expect(offers(settings(), { decks: decksWith({ retention: 0.95, newPerDay: 4 }, {}) })).toBe(true);
      expect(offers(settings(), { decks: decksWith({ retention: 0.95 }) })).toBe(false);
      expect(offers(settings({ newPerDay: 0 }))).toBe(false);
    });
  });

  test('counting failed words again is only asked where there is a limit, a deck’s own too', async () => {
    expect(at(render(), 'study-set-count-fails').exists()).toBe(false);
    const decks = decksOf({ decks: [studyDeck({ settings: { maxReviews: 50 } })] }, []);
    expect(at(render(settings(), { decks }), 'study-set-count-fails').exists()).toBe(true);
    const page = render(withOptions({ maxReviews: 100 }));
    await change(page, 'study-set-count-fails', null);
    expect(saved(page)).toEqual([{ options: { countFails: true } }]);
  });

  test('the zone is the one of the device until they choose another, and again when they want', async () => {
    const page = render(withOptions({ autoTimeZone: false }));
    const zone = at(page, 'study-set-zone');
    expect(
      zone
        .findAll('option')
        .find((one) => one.attributes('selected') !== undefined)
        ?.text(),
    ).toBe('America/Bogota');
    await change(page, 'study-set-zone', 'This device');
    expect(saved(page)).toEqual([{ options: { autoTimeZone: true }, timeZone: 'Europe/Madrid' }]);
  });

  test('a line that opens a window says what there is in it now', async () => {
    offered = ['kiku'];
    const now = withOptions({
      weekdayLoad: [0, 1, 1, 1, 1, 1, 0.5],
      slipAt: 1,
      template: 'kiku',
      front: 'hint',
      backSound: 'none',
      restEvery: 50,
    });
    files.working.value = 'csv';
    files.words.value = 1;
    files.total.value = 3;
    const page = render(now);
    await nextTick();
    const doors = page.findAll('.door').map((door) => door.findAll('span').map((part) => part.text()));
    expect(doors).toEqual([
      ['Easy days', 'Sat, Sun'],
      ['Leeches', 'After 1 miss'],
      ['Advanced'],
      ['Card settings', 'Normal'],
      ['Time and breaks', 'Break every 50'],
      ['Keys'],
      ['Your data', '33%'],
    ]);
    const none = render(withOptions({ slipAt: 0, template: 'gone' }));
    expect(none.findAll('.door__value').map((value) => value.text())).toEqual([
      'None',
      'Off',
      'Normal',
      'No breaks',
      '33%',
    ]);
  });

  test.each<[SettingPart]>([['days'], ['slipping'], ['advanced'], ['card'], ['breaks'], ['data']])(
    'the window of %s is asked for with a press',
    async (part) => {
      const page = render();
      await change(page, `study-open-${part}`, null);
      expect(page.emitted('open')).toEqual([[part]]);
    },
  );

  test('only what this device can do is offered', async () => {
    has = ['coarse'];
    Reflect.deleteProperty(navigator, 'vibrate');
    const phone = render();
    await nextTick();
    const shown = (page: VueWrapper) =>
      ['study-set-swipe', 'study-set-swipe-left', 'study-set-swipe-mouse', 'study-set-vibrate', 'study-open-keys'].map(
        (id) => at(page, id).exists(),
      );
    expect(shown(phone)).toEqual([true, true, false, false, false]);
    has = ['fine'];
    const computer = render();
    await nextTick();
    expect(shown(computer)).toEqual([false, false, true, false, true]);
  });

  test('their Anki has its line once there is something to say of it', async () => {
    const line = (page: VueWrapper) => (at(page, 'study-open-anki').exists() ? read(page, 'study-open-anki') : null);
    expect(line(render())).toBeNull();
    here.value = { files: 2, bytes: 10, limit: 100 };
    expect(line(render())).toBe('Anki');
    here.value = null;
    place = '1234567890';
    addon.known = {};
    expect(line(render())).toBe('AnkiNot connected');
    addon.links = [{ id: 'a' }];
    expect(line(render())).toBe('AnkiConnected');
  });

  test('a setting that some decks have their own way says so, and leads to theirs', async () => {
    const [one, two] = decksOf({ decks: [studyDeck({ id: 1 }), studyDeck({ id: 2, name: 'Movies' })] }, []) as [
      Deck,
      Deck,
    ];
    const open = vi.fn();
    const theirs: Partial<Record<keyof DeckSettings, Deck[]>> = { newPerDay: [one], maxReviews: [one, two] };
    const page = render(settings(), { decksWith: (key) => theirs[key] ?? [], open });
    const [single, several] = page.findAll('[data-testid="study-own-way"]');
    expect(single?.text()).toBe('JLPT N5 uses its own');
    await single?.trigger('click');
    expect(open).toHaveBeenLastCalledWith(one);
    expect(several?.text()).toContain('2 decks use their own');
    const names = several?.findAll('button') ?? [];
    expect(names.map((name) => name.text())).toEqual(['JLPT N5', 'Movies']);
    await names[1]?.trigger('click');
    expect(open).toHaveBeenLastCalledWith(two);
  });
});

describe('the windows', () => {
  function render(
    now: StudySettings = settings(),
    { decks = [studyDeck({ id: 3 })], ...more }: Partial<StudySummary> = {},
  ) {
    const study = markRaw({
      settings: ref(now),
      summary: ref(summary({ decks, ...more })),
      saveSettings: vi.fn(async (_: StudySettingsPatch) => true),
      setDeckSettings: vi.fn(async () => true),
      forgetHistory: vi.fn(async (): Promise<number | null> => 99),
      restoreHistory: vi.fn(async (_: number) => true),
      load: vi.fn(async () => {}),
    });
    const page = mount(Windows, {
      props: {
        study: study as never,
        settings: now,
        decks: decksOf({ decks }, []),
        cards: 1000,
        studied: true,
        files: files as never,
      },
      global,
      attachTo: document.body,
    });
    return {
      page,
      study,
      /** What the cards have is in pages of one window. */
      open: async (step: SettingPart | CardPart | number) => {
        const part = CARD_PARTS.find(({ id }) => id === step);
        page.vm.go(part ? 'card' : (step as SettingPart | number));
        await flushPromises();
        if (part) await at(page, `study-card-${part.id}`).trigger('click');
        await flushPromises();
      },
      press: async (id: string) => {
        await at(page, id).trigger('click');
        await flushPromises();
      },
      title: () => page.find('h2').text(),
      patches: () => study.saveSettings.mock.calls.map(([patch]) => patch),
    };
  }
  const sample = () => {
    const schedule = reviewSchedule({ intervalDays: 30 });
    const word = { ...studyCard().word, frequency: 512 };
    answers['GET sample'] = () => ({ card: studyCard(undefined, { schedule, word } as object) });
  };

  test.each<[SettingPart | CardPart, string, string | null, Partial<StudyOptions>, Partial<StudyOptions>?]>([
    ['look', 'study-set-text', 'Extra large', { textSize: 'largest' }],
    ['front', 'study-set-front', 'Sentence', { front: 'sentence' }],
    ['front', 'study-set-front-reading', 'When it is new', { frontReading: 'new' }],
    ['scene', 'study-set-picture', 'Also before, covered', { picture: 'covered' }],
    ['scene', 'study-set-scenes', 'Always the same one', { scenes: 'same' }],
    ['answer', 'study-set-translation', null, { hideTranslation: true }],
    ['answer', 'study-set-pitch', null, { pitch: false }],
    ['answer', 'study-set-rank', null, { rank: true }],
    ['answer', 'study-set-kanji', null, { kanji: true }],
    ['answer', 'study-set-standing', null, { standing: true }],
    ['sound', 'study-set-front-sound', 'Word, when it is new', { frontSound: 'new' }],
    ['sound', 'study-set-back-sound', 'Word, then sentence', { backSound: 'both' }],
    ['sound', 'study-set-speed', 'Slow', { soundSpeed: 0.75 }],
    ['slipping', 'study-set-slip', '8', { slipAt: 8 }],
    ['slipping', 'study-set-slip-pause', null, { slipPause: true }],
    ['slipping', 'study-set-fails', '3', { failsToday: 3 }],
    ['advanced', 'study-set-longest', '6 months', { longestWait: 183 }],
    ['advanced', 'study-set-learn-ahead', '0', { learnAhead: 0 }],
    ['breaks', 'study-set-rest', '50', { restEvery: 50 }],
    ['breaks', 'study-set-show-after', '12', { showAfter: 12 }],
    ['breaks', 'study-set-fail-unshown', null, { failUnshown: true }, { showAfter: 8 }],
    ['breaks', 'study-set-fail-after', '20', { failAfter: 20 }],
    ['days', 'study-set-day-0', null, { weekdayLoad: [0.5, 1, 1, 1, 1, 1, 1] }],
  ])('in %s, %s with %s is saved at once, and nothing else with it', async (part, id, to, options, before = {}) => {
    sample();
    const { page, open, patches } = render(withOptions(before));
    await open(part);
    await change(page, id, to);
    expect(patches()).toEqual([{ options }]);
  });

  test('what only counts with something else on is not asked without it', async () => {
    const { page, open } = render(withOptions({ slipAt: 0 }));
    await open('slipping');
    expect(at(page, 'study-set-slip-pause').exists()).toBe(false);
    expect(at(page, 'study-set-slip').get('input').element.value).toBe('Never');
    await open('breaks');
    expect(at(page, 'study-set-fail-unshown').exists()).toBe(false);
  });

  describe('a sample of their cards', () => {
    const sides = (page: VueWrapper) => ['front', 'answer'].map((side) => read(page, `study-sample-${side}`));

    test('shows on both sides what each setting does', async () => {
      sample();
      const { page, open } = render();
      await open('answer');
      expect(sides(page)).toEqual([
        '食べる毎日パンを食べる',
        '食たべるたべる [2]to eat毎日パンを食べるI eat bread every day.',
      ]);
      const all: Partial<StudyOptions> = {
        frontReading: 'always',
        hideTranslation: true,
        pitch: false,
        rank: true,
        standing: true,
        textSize: 'large',
      };
      await page.setProps({ settings: withOptions(all) });
      expect(sides(page)).toEqual([
        '食たべる毎日パンを食べる',
        '食たべる#512Matureto eat毎日パンを食べるI eat bread every day.',
      ]);
      expect(at(page, 'study-sample-answer').find('.sample-side__translation').classes()).toContain('is-covered');
      expect(at(page, 'study-sample-front').attributes('style')).toContain('--card-text: 1.15');
      await page.setProps({ settings: withOptions({ front: 'sentence', picture: 'front' }) });
      expect(sides(page)[0]).toBe('毎日パンを食べる');
      expect(at(page, 'study-sample-front').find('img').attributes('src')).toBe('https://cdn.test/scene-1.webp');
    });

    test('is one side at a time: the one that the page is about, or the one they press', async () => {
      sample();
      const { page, open } = render();
      const inSight = () => at(page, 'study-sample').get('.is-on [data-testid]').attributes('data-testid');
      await open('front');
      expect(inSight()).toBe('study-sample-front');
      await open('answer');
      expect(inSight()).toBe('study-sample-answer');
      await at(page, 'study-sample-side-front').setValue();
      expect(inSight()).toBe('study-sample-front');
    });

    test('is asked for once, whichever of the pages is first', async () => {
      sample();
      const { open, page } = render();
      await open('look');
      await open('front');
      expect(sent).toEqual([['GET sample', null]]);
      expect(sides(page)[0]).toBe('食べる毎日パンを食べる');
    });

    test('is in the design that they choose, with who made it', async () => {
      sample();
      offered = ['kiku', 'lapis'];
      const { page, open, patches } = render();
      await open('look');
      expect(at(page, 'study-design-credit').exists()).toBe(false);
      await change(page, 'study-set-design', 'Lapis');
      expect(patches()).toEqual([{ options: { template: 'lapis' } }]);
      await page.setProps({ settings: withOptions({ template: 'lapis' }) });
      expect(page.findAll('.design').map((side) => side.text())).toEqual(['lapis', 'lapis']);
      const credit = at(page, 'study-design-credit');
      expect(credit.text()).toMatch(/^Lapis [\d.]+, made by the Anki community \(GPL-3\.0\)\. About this design$/);
      expect(at(page, 'study-design-license').attributes('href')).toBe('https://cards.test/lapis/LICENSE.txt');
      // It decides by itself all but these.
      await open('answer');
      expect(page.findAll('.study-line__name').map((name) => name.text())).toEqual([
        'Cover the translation',
        'Manage custom dictionaries Upload your own dictionaries to see them on your cards.',
      ]);
    });

    test('is in ours while the design cannot be drawn, and says so', async () => {
      sample();
      offered = ['kiku', 'lapis'];
      const { page, open } = render(withOptions({ template: 'kiku' }));
      await open('look');
      page.getComponent(Design).vm.$emit('failed');
      await nextTick();
      expect(at(page, 'study-sample').text()).toContain('This design could not be loaded.');
      expect(sides(page)[0]).toBe('食べる毎日パンを食べる');
      await page.setProps({ settings: withOptions({ template: 'lapis' }) });
      expect(page.findAll('.design')).toHaveLength(2);
    });

    test('without any card the settings are there all the same', async () => {
      answers['GET sample'] = () => ({ card: null });
      const { page, open } = render();
      await open('front');
      expect(at(page, 'study-sample').text()).toMatch(/^Front\s*Answer$/);
      expect(at(page, 'study-set-front').exists()).toBe(true);
    });
  });

  test('how the card looks on this device stays on it', async () => {
    const { page, open, patches } = render();
    await open('look');
    await change(page, 'study-set-width', 'Whole screen');
    await change(page, 'study-set-compact', null);
    expect(patches()).toEqual([]);
    expect(JSON.parse(localStorage.getItem('nd-study-view') ?? '')).toEqual({ width: 'full', compact: true });
    localStorage.clear();
  });

  test('a phone has no room for a card of another width', async () => {
    has = ['coarse'];
    const { page, open } = render();
    await open('look');
    expect(at(page, 'study-set-width').exists()).toBe(false);
  });

  describe('the dictionaries of the cards', () => {
    const names = (page: VueWrapper) =>
      page.findAll('[data-testid="study-set-dictionary"] .study-line__name').map((name) => name.text());
    afterEach(() => {
      uploaded = [];
    });

    test('whoever has only ours is told how to have more', async () => {
      const { page, open } = render();
      await open('answer');
      expect(at(page, 'study-set-dictionaries-same').exists()).toBe(false);
      expect(at(page, 'study-manage-dictionaries').attributes('href')).toBe('/user/dictionaries');
    });

    test('go as in the search until the reader wants an order of their own', async () => {
      uploaded = [dictionary(1), dictionary(2), dictionary(3, { hasTerms: false })];
      const { page, open, patches } = render();
      await open('answer');
      await flushPromises();
      expect(names(page)).toEqual([]);
      await change(page, 'study-set-dictionaries-same', null);
      const own = ['custom:1', 'jmdict', 'custom:2'].map((id) => ({ id, on: true }));
      expect(patches()).toEqual([{ options: { dictionaries: own } }]);

      await page.setProps({ settings: withOptions({ dictionaries: own }) });
      // One that only says how common a word is has no meanings to show.
      expect(names(page)).toEqual(['Dictionary 1', 'Nadeshiko JMdict', 'Dictionary 2']);
      await page.find('[aria-label="Move up: Dictionary 2"]').trigger('click');
      expect(patches().at(-1)).toEqual({
        options: { dictionaries: ['custom:1', 'custom:2', 'jmdict'].map((id) => ({ id, on: true })) },
      });
      await page.find('[role="switch"][aria-label="Dictionary 1"]').trigger('click');
      expect(patches().at(-1)).toEqual({ options: { dictionaries: [{ id: 'custom:1', on: false }, ...own.slice(1)] } });
      await change(page, 'study-set-dictionaries-same', null);
      expect(patches().at(-1)).toEqual({ options: { dictionaries: null } });
    });

    test('the last one stays, and one that is off in the search cannot be on here', async () => {
      uploaded = [dictionary(1, { enabled: false }), dictionary(2)];
      const dictionaries = [{ id: 'jmdict', on: false }];
      const { page, open } = render(withOptions({ dictionaries }));
      await open('answer');
      await flushPromises();
      const isStuck = (name: string) =>
        page.find(`[role="switch"][aria-label="${name}"]`).attributes('disabled') !== undefined;
      expect([isStuck('Dictionary 1'), isStuck('Dictionary 2'), isStuck('Nadeshiko JMdict')]).toEqual([
        true,
        true,
        false,
      ]);
      expect(page.text()).toContain('Off in the search');
    });
  });

  describe('the easy days', () => {
    test('begin on Monday, and each press takes one on to the next', async () => {
      const { page, study, open, patches } = render();
      await open('days');
      const days = () =>
        at(page, 'study-set-days')
          .findAll('button')
          .map((day) => day.attributes('aria-label'));
      expect(days()).toEqual([
        'Monday: Normal',
        'Tuesday: Normal',
        'Wednesday: Normal',
        'Thursday: Normal',
        'Friday: Normal',
        'Saturday: Normal',
        'Sunday: Normal',
      ]);
      for (const state of ['Fewer', 'None', 'Normal']) {
        await change(page, 'study-set-day-6', null);
        await page.setProps({ settings: withOptions(patches().at(-1)?.options ?? {}) });
        expect(days()[5]).toBe(`Saturday: ${state}`);
      }
      expect(study.saveSettings).toHaveBeenCalledTimes(3);
    });

    test('cannot all be of rest', async () => {
      const { page, open, patches } = render(withOptions({ weekdayLoad: [0, 0, 0, 0.5, 0, 0, 0] }));
      await open('days');
      await change(page, 'study-set-day-3', null);
      expect(patches()).toEqual([{ options: { weekdayLoad: [0, 0, 0, 1, 0, 0, 0] } }]);
    });

    test('a pile is shared out at the pace they choose, and at none before', async () => {
      const choices = [
        { perDay: 40, minutes: 10, doneBy: 20_530 },
        { perDay: 80, minutes: 20, doneBy: 20_526 },
      ];
      answers['GET catch-up'] = () => ({ waiting: 300, usual: 40, choices });
      const behind = { away: 9, waiting: 300 } as never;
      const { page, study, open } = render(settings(), { behind });
      await open('days');
      expect(study.saveSettings).not.toHaveBeenCalled();
      const paces = at(page, 'study-spread')
        .findAll('button')
        .map((pace) => pace.text());
      expect(paces).toEqual(['40 cards a day', '80 cards a day']);
      await change(page, 'study-pace-80', null);
      expect(study.saveSettings).toHaveBeenCalledWith({ options: { catchUp: { perDay: 80, since: 20_522 } } });
    });

    test('without a pile there is nothing to share out', async () => {
      const { page, open } = render();
      await open('days');
      expect(page.text()).toContain('Nothing has piled up');
      expect(at(page, 'study-spread').attributes('disabled')).toBeDefined();
    });
  });

  describe('a pace of their own', () => {
    const weights = [...usualWeights(6)].map((one) => one + 0.01);
    const own = (weightsFrom: StudySettings['weightsFrom']) =>
      settings({ weights, weightsFrom, weightsAt: NOON, weightsReviews: 1240 });

    test.each(['fit', 'import', 'hand'] as const)('with one of %s they can go back for good', async (from) => {
      const { page, open, patches } = render(own(from));
      await open('advanced');
      await change(page, 'study-memory-back', null);
      expect(patches()).toEqual([{ weights: null, options: { autoFit: false } }]);
    });

    test('with the usual one there is nowhere to go back to', async () => {
      const { page, open } = render();
      await open('advanced');
      expect(at(page, 'study-memory-back').exists()).toBe(false);
    });

    test.each([
      ['FSRS-6', usualWeights(6), 21],
      ['FSRS-7', usualWeights(7), 34],
      ['an older Anki', usualWeights(6).slice(0, 19), 21],
    ])('the numbers of %s are taken as they are pasted, and kept', async (_which, numbers, taken) => {
      const { page, open, press, title, patches } = render();
      await open('advanced');
      await press('study-memory-paste');
      expect(title()).toBe('A pace of your own');
      expect(document.activeElement).toBe(at(page, 'study-set-weights').element);
      expect(at(page, 'study-settings-done').attributes('disabled')).toBeDefined();
      await change(page, 'study-set-weights', numbers.join(', '));
      expect(at(page, 'study-settings-done').attributes('disabled')).toBeUndefined();
      await page.get('form').trigger('submit');
      const [patch] = patches() as [{ weights: number[]; options: object }];
      expect(patch.weights).toHaveLength(taken);
      expect(patch.weights.slice(0, 19)).toEqual(numbers.slice(0, 19));
      // Nobody works out others in their place.
      expect(patch.options).toEqual({ autoFit: false });
      expect(title()).toBe('Advanced');
    });

    test('other numbers are not, and it says so until they change', async () => {
      const { page, open, press, title, patches } = render(own('hand'));
      await open('advanced');
      await press('study-memory-paste');
      expect(at(page, 'study-set-weights').element).toHaveProperty('value', expect.stringMatching(/^0\.222, /));
      await change(page, 'study-set-weights', '0.4, 0.6, 2.4');
      await page.get('form').trigger('submit');
      expect([patches(), title()]).toEqual([[], 'A pace of your own']);
      expect(page.find('[role="alert"]').text()).toContain('There have to be 21 or 34 numbers.');
      expect(at(page, 'study-set-weights').attributes('aria-invalid')).toBe('true');
      await change(page, 'study-set-weights', '0.4');
      expect(page.find('[role="alert"]').exists()).toBe(false);
    });
  });

  describe('moving the cards they have', () => {
    const days = (...first: number[]) => Array.from({ length: 30 }, (_, i) => first[i] ?? 0);
    const before = days(1500, 45, 30, 15);
    const after = days(150, 495, 480, 465);
    const moving = (moved: number) => {
      answers['POST dates/preview'] = () => ({ moved, cards: 3000, before, after });
      answers['POST dates'] = () => ({ moved, cards: 3000, before, after, batch: '12' });
    };
    beforeEach(() => vi.useFakeTimers({ now: NOON, toFake: ['Date'] }));
    afterEach(() => vi.useRealTimers());

    test('shows the days before and after for the settings on the screen, and moves nothing yet', async () => {
      moving(1350);
      const { page, open, press, title } = render(settings({ retention: 0.85 }));
      await open('days');
      await press('study-dates-open');
      expect(title()).toBe('Move your cards');
      const { weekdayLoad } = settings().options;
      expect(sent).toEqual([
        ['POST dates/preview', { settings: { retention: 0.85, options: { weekdayLoad } }, reader: 7 }],
      ]);
      expect(at(page, 'study-dates').text()).toContain('1,350 cards get another day with these settings.');
      expect(at(page, 'study-dates-day').text()).toBe('Today Now: 1,500 · After: 150');
      // Both rows on the same scale.
      const heights = page
        .findAll('.moved-days__row')
        .map((row) => row.findAll('i').map((one) => (one.element as HTMLElement).style.height));
      expect(heights).toEqual([
        ['100%', '3%', '2%', '1%'],
        ['10%', '33%', '32%', '31%'],
      ]);
      await page.get('input[type="range"]').setValue('1');
      expect(at(page, 'study-dates-day').text()).toBe('Wednesday, March 11 Now: 45 · After: 495');
    });

    test('they are moved with a press, and come back with another', async () => {
      moving(1350);
      answers['POST dates/12/undo'] = () => ({ cards: 1350 });
      const { page, open, press, title } = render();
      await open('advanced');
      await press('study-dates-open');
      await page.get('form').trigger('submit');
      await flushPromises();
      expect(title()).toBe('Advanced');
      expect(said.at(-1)).toMatchObject({ message: '1,350 cards moved', action: 'Undo' });
      await said.at(-1)?.run?.();
      expect(sent.slice(1)).toEqual([
        ['POST dates', { reader: 7 }],
        ['POST dates/12/undo', { reader: 7 }],
      ]);
      expect(said.at(-1)?.message).toBe('Undone');
    });

    test('with nothing to move it says so, and cannot be done', async () => {
      moving(0);
      const { page, open, press } = render();
      await open('days');
      await press('study-dates-open');
      expect(at(page, 'study-dates').text()).toBe('Your cards already have the days these settings give.');
      expect(at(page, 'study-settings-done').attributes('disabled')).toBeDefined();
    });

    test('days that did not come can be asked for again', async () => {
      answers['POST dates/preview'] = () => {
        throw new Error('no connection');
      };
      const { page, open, press } = render();
      await open('days');
      await press('study-dates-open');
      expect(at(page, 'study-settings-done').attributes('disabled')).toBeDefined();
      moving(20);
      await page.get('[role="alert"] button').trigger('click');
      await flushPromises();
      expect(at(page, 'study-dates').text()).toContain('20 cards get another day');
      expect(at(page, 'study-settings-done').attributes('disabled')).toBeUndefined();
    });
  });

  test('the day is put in rounds from here too, and goes on in the start page', async () => {
    const state = { rounds: null, times: [], left: 80, pace: 10, last: null, now: Date.now() };
    answers['GET rounds'] = () => state;
    answers['POST rounds'] = () => state;
    const { page, open, press, title } = render();
    await open('breaks');
    await press('study-rounds-offer');
    expect(title()).toBe("Split today's cards into rounds");
    await change(page, 'study-rounds-late', 'Add to the next one');
    await page.get('form').trigger('submit');
    await flushPromises();
    expect(sent.at(-1)).toEqual(['POST rounds', { minutes: 240, every: 60, late: 'carry', cards: null, reader: 7 }]);
    expect(push).toHaveBeenCalledWith('/srs');
  });

  describe('the keys', () => {
    const key = (page: VueWrapper, id: string, pressed: string) => at(page, id).trigger('keydown', { key: pressed });

    test('one is changed by pressing the new one, which whatever had it loses', async () => {
      const { page, open, patches } = render(withOptions({ buttons: 4 }));
      await open('keys');
      expect(at(page, 'study-key-undo').text()).toBe('U');
      expect(at(page, 'study-keys-usual').exists()).toBe(false);
      await change(page, 'study-key-undo', null);
      expect(at(page, 'study-key-undo').text()).toBe('Press a key…');
      await key(page, 'study-key-undo', 'Shift');
      expect(patches()).toEqual([]);
      await key(page, 'study-key-undo', 'S');
      const keys = { undo: 's', scene: '' };
      expect(patches()).toEqual([{ options: { keys } }]);
      await page.setProps({ settings: withOptions({ buttons: 4, keys }) });
      expect([read(page, 'study-key-undo'), read(page, 'study-key-scene')]).toEqual(['S', 'None']);
      await change(page, 'study-keys-usual', null);
      expect(patches().at(-1)).toEqual({ options: { keys: {} } });
    });

    test('Backspace leaves it without one, and Escape as it was with the window open', async () => {
      const { page, open, patches } = render();
      await open('keys');
      const closes = () => page.get('[role="dialog"]').attributes('close-on-escape');
      expect(closes()).toBe('true');
      await change(page, 'study-key-known', null);
      expect(closes()).toBe('false');
      await key(page, 'study-key-known', 'Escape');
      expect([read(page, 'study-key-known'), closes(), patches()]).toEqual(['K', 'true', []]);
      await change(page, 'study-key-known', null);
      await key(page, 'study-key-known', 'Backspace');
      expect(patches()).toEqual([{ options: { keys: { known: '' } } }]);
    });

    test('nothing is changed by a key pressed on one that was not asked for', async () => {
      const { page, open, patches } = render();
      await open('keys');
      await key(page, 'study-key-undo', 'x');
      expect(patches()).toEqual([]);
    });
  });

  describe('their data', () => {
    const under = (page: VueWrapper) => page.findAll('.data__state').map((one) => one.text().replace(/\s+/g, ' '));

    test('says how big the deck will be before it starts, with what the cards brought from Anki', async () => {
      const about = async (cards: number, own = true) => {
        const { page, open } = render(withOptions({ own }));
        await page.setProps({ cards });
        await open('data');
        return page.findAll('.study-line__name')[1]?.text().replace(/\s+/g, ' ');
      };
      expect(await about(1000)).toContain('about 140 MB');
      expect(await about(3)).toContain('about 1 MB');
      here.value = { files: 9, bytes: 1_720_000_000, limit: 5e9 };
      expect(await about(5900)).toContain('about 1.7 GB in 4 files');
      // They show our scenes.
      expect(await about(5900, false)).toContain('about 826 MB in 2 files');
    });

    test('the history is cleared after a question, and can be brought back', async () => {
      const { page, study, open, press, title } = render();
      await open('data');
      await press('study-history');
      expect(title()).toBe('Clear your history?');
      expect(study.forgetHistory).not.toHaveBeenCalled();
      expect(page.get('form').text()).not.toContain('Anki');

      study.forgetHistory.mockResolvedValueOnce(null);
      await page.get('form').trigger('submit');
      await flushPromises();
      // It could not be done, and is still there to be tried again.
      expect([title(), said]).toEqual(['Clear your history?', []]);

      await page.get('form').trigger('submit');
      await flushPromises();
      expect(page.find('[role="dialog"]').exists()).toBe(false);
      expect(said).toMatchObject([{ message: 'History cleared', action: 'Undo' }]);
      await said[0]?.run?.();
      expect(study.restoreHistory).toHaveBeenCalledWith(99);
    });

    test('with no history there is nothing to clear', async () => {
      const { page, open } = render();
      await page.setProps({ studied: false });
      await open('data');
      expect(at(page, 'study-history').attributes('disabled')).toBeDefined();
    });

    test('each file is asked for with its own button, and none without words', async () => {
      const { page, open } = render();
      await open('data');
      for (const kind of ['anki', 'csv', 'json']) await change(page, `study-export-${kind}`, null);
      expect(files.save.mock.calls).toEqual([['anki'], ['csv'], ['json']]);
      await page.setProps({ cards: 0 });
      expect(at(page, 'study-export-csv').attributes('disabled')).toBeDefined();
      expect(at(page, 'study-import-link').attributes('href')).toBe('/srs/import');
    });

    test('while one is made its line says how far it is, and can be stopped', async () => {
      files.working.value = 'csv';
      files.words.value = 80;
      files.total.value = 1000;
      const { page, open } = render();
      await open('data');
      expect(under(page)).toEqual(['', '80 of 1,000 words · Keep this page open', '']);
      expect(at(page, 'study-export-json').attributes('disabled')).toBeDefined();
      await change(page, 'study-export-cancel', null);
      expect(files.cancel).toHaveBeenCalledTimes(1);
    });

    test('a deck comes with how to keep the dates in Anki, and what is missing', async () => {
      files.ready.value = 'anki';
      files.missing.value = 2;
      const { page, open } = render();
      await open('data');
      expect(under(page)[0]).toMatch(/Import any learning progress.*2 pictures or sounds could not be downloaded/);
      expect(under(page)[0]).not.toContain('Delete the Nadeshiko deck');
      files.ready.value = 'csv';
      files.missing.value = 0;
      await nextTick();
      expect(under(page)).toEqual(['', 'Your file is ready.', '']);
      files.ready.value = null;
      files.failed.value = 'json';
      await nextTick();
      expect(under(page)).toEqual(['', '', 'The file could not be made. Try again.']);
    });

    test('a deck says how many cards stay out of it, for being of no word', async () => {
      files.ready.value = 'anki';
      [files.words.value, files.left.value] = [40, 2];
      const { page, open } = render();
      await open('data');
      expect(under(page)[0]).toMatch(/Your deck is ready.*2 cards are not about a word, so they are not in this deck/);
      files.left.value = 40;
      await nextTick();
      expect(under(page)[0]).toBe('40 cards are not about a word, so they are not in this deck. The backup has them.');
      [files.words.value, files.left.value] = [0, 0];
    });

    test('where the design can be another, it says how Anki gets the new one', async () => {
      offered = ['kiku'];
      files.ready.value = 'anki';
      const { page, open } = render();
      await open('data');
      expect(under(page)[0]).toContain('Delete the Nadeshiko deck in Anki first');
    });
  });

  describe('their Anki', () => {
    const link = (id = 'a', seenAt: number | null = 5) => ({ id, about: { system: 'Linux', addon: '1.4.0' }, seenAt });
    const linked = (...links: object[]) => Object.assign(addon, { known: {}, links });

    test('says how to connect it while there is none', async () => {
      place = '1234567890';
      addon.known = {};
      const { page, open, title } = render();
      await open('anki');
      expect(title()).toBe('Anki');
      expect(at(page, 'study-anki-connect').exists()).toBe(true);
      expect(at(page, 'study-set-anki-words').exists()).toBe(false);
      await at(page, 'study-anki-options').trigger('click');
      expect(newDeck.value).toEqual({ way: 'anki' });
      expect(at(page, 'study-anki-connect').exists()).toBe(false);
    });

    test('one that could not be loaded can be asked for again', async () => {
      askAnki.load.mockResolvedValueOnce(false);
      const { page, open } = render();
      await open('anki');
      expect(page.get('[role="alert"]').text()).toContain('Your Anki could not be loaded.');
      linked(link());
      await page.get('[role="alert"] button').trigger('click');
      await flushPromises();
      expect(at(page, 'study-anki-link').text()).toContain('Synced 2 hours ago');
    });

    test('its decks lead to their settings, and those go back to it', async () => {
      linked(link());
      const theirs = studyDeck({ id: 4, name: 'Mining', anki: 9, sources: [] });
      const { page, study, open, press, title } = render(settings(), { decks: [studyDeck({ id: 3 }), theirs] });
      await open('anki');
      expect(page.findAll('[data-testid="study-anki-deck"]').map((deck) => deck.text())).toEqual(['Mining']);
      await press('study-anki-deck');
      expect(title()).toBe('Mining');
      await press('study-window-back');
      expect(title()).toBe('Anki');
      // One that goes away somewhere else.
      await press('study-anki-deck');
      await page.setProps({ decks: [] });
      expect(title()).toBe('Anki');
      expect(study.saveSettings).not.toHaveBeenCalled();
    });

    test('what goes from one to the other is each a switch', async () => {
      linked(link());
      inAnki.value = { on: false, there: 0, waiting: 0, lacking: 0 };
      const { page, open } = render();
      await open('anki');
      await change(page, 'study-set-anki-words', null);
      await change(page, 'study-set-anki-reviews', null);
      expect(askAnki.setOption.mock.calls).toEqual([
        ['words', false],
        ['reviews', false],
      ]);
      await change(page, 'study-set-anki-own', null);
      expect(wordsInAnki.turn).toHaveBeenCalledWith(true);
      const words = () => at(page, 'study-set-anki-own').element.closest('.study-line')?.textContent?.trim();
      for (const [state, text] of [
        [{ there: 40, waiting: 0, lacking: 0 }, '40 '],
        [{ there: 10, waiting: 5, lacking: 85 }, '15 of 100'],
      ] as const) {
        inAnki.value = { on: true, ...state };
        await nextTick();
        expect(words()).toContain(text);
      }
      isTooOld.value = true;
      inAnki.value = { on: false, there: 0, waiting: 0, lacking: 0 };
      await nextTick();
      expect(at(page, 'study-set-anki-own').attributes('disabled')).toBeDefined();
    });

    test('is disconnected when they are sure, told apart by when each one synced', async () => {
      linked(link('a'), link('b', null));
      const { page, open, press } = render();
      await open('anki');
      await press('study-anki-disconnect');
      expect(at(page, 'sure').text()).toContain('Synced 2 hours ago');
      expect(askAnki.disconnect).not.toHaveBeenCalled();
      await at(page, 'sure').get('button').trigger('click');
      expect(askAnki.disconnect).toHaveBeenCalledExactlyOnceWith('a');
      expect(at(page, 'sure').exists()).toBe(false);
    });

    test('their pictures and sounds can be hidden, or deleted when they are sure', async () => {
      addon.known = {};
      here.value = { files: 1, bytes: 5_000_000, limit: 5_368_709_120 };
      const { page, open, press, patches } = render();
      await open('anki');
      expect(page.text()).toContain('1 file, 4.8 MB of 5 GB');
      await change(page, 'study-set-own', null);
      expect(patches()).toEqual([{ options: { own: false } }]);
      await press('study-own-delete');
      expect(ownFiles.remove).not.toHaveBeenCalled();
      await at(page, 'sure').get('button').trigger('click');
      expect(ownFiles.remove).toHaveBeenCalledTimes(1);
    });
  });

  test('a deck has its own settings here too, under its name', async () => {
    const { page, study, open, title } = render();
    await open(3);
    expect(title()).toBe('JLPT N5');
    await change(page, 'study-deck-new', '5');
    expect(study.setDeckSettings).toHaveBeenCalledWith(3, { newPerDay: 5 });
    expect(study.saveSettings).not.toHaveBeenCalled();
  });

  test('from the first one there is no way back, and it closes with its cross', async () => {
    const { page, open, press } = render();
    await open('breaks');
    expect(at(page, 'study-window-back').exists()).toBe(false);
    await press('study-window-close');
    expect(page.find('[role="dialog"]').exists()).toBe(false);
    // The next one does not go back to it.
    await open('days');
    expect(at(page, 'study-window-back').exists()).toBe(false);
  });
});
