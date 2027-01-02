// @vitest-environment happy-dom
import { newSchedule } from '@brigadasos/nadeshiko-shared/study';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import { deckCard } from '../../../../test/anki-deck-server';
import { importedByNuxt, studyComponents, studyStubs } from '../../../../test/study-components';
import {
  ankiLook,
  cardOfTheirs,
  noteType,
  ownScene,
  reviewSchedule,
  RULES,
  scene,
  studyCard,
  studyDeck,
} from '../../../../test/study-fixtures';
import { studyI18n, studyI18nPlugin } from '../../../../test/study-i18n';
import { type CardActions, useCardActions } from '~/composables/useCardActions';
import { useCardDetails } from '~/composables/useCardDetails';
import * as hovering from '~/composables/useHoverIntent';
import * as longPress from '~/composables/useLongPress';
import * as phone from '~/composables/usePhone';
import type { ExportedReview, StudyCard } from '~/utils/study';
import type { AnkiCardDetail, CardDetail, CardReview, ListedCard } from '~/utils/studyCards';

vi.mock('~/utils/apiError', async (original) => ({
  ...(await original<typeof import('~/utils/apiError')>()),
  handleApiError: vi.fn(),
}));
vi.mock('~/utils/posthogClient', () => ({ posthog: { capture: vi.fn() } }));

const play = vi.fn();
importedByNuxt(hovering, longPress, phone);
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({
  formatNumber: String,
  formatPercent: (value: number) => `${Math.round(value * 100)}%`,
  formatDate: (at: number) => `day ${at}`,
}));
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('useRoute', () => ({ query: { sort: 'lapses' } }));
vi.stubGlobal('userStore', () => ({ userId: '7' }));
vi.stubGlobal('useMediaName', () => ({ mediaName: (media: { nameEn: string }) => media.nameEn }));
vi.stubGlobal('useContentRating', () => ({ shouldBlur: (rating: string) => rating === 'QUESTIONABLE' }));
vi.stubGlobal('useSceneAudio', () => ({ playing: ref(false), play, stop: vi.fn() }));
vi.stubGlobal('useRuntimeConfig', () => ({ public: { cardOrigin: 'https://cards.test' } }));
vi.stubGlobal('useActionToast', () => () => () => {});
const openMenu = ref<string | null>(null);
vi.stubGlobal('useDropdownState', () => ({ openDropdownId: openMenu, isTokenTooltipOpen: ref(false) }));

import Detail from './Detail.vue';
import History from './History.vue';
import Memory from './Memory.vue';
import Row from './Row.vue';
import ScenePicker from './ScenePicker.vue';
import WordPicker from './WordPicker.vue';

const global = {
  plugins: [studyI18nPlugin],
  components: studyComponents,
  stubs: {
    ...studyStubs,
    NuxtLink: { props: ['to'], template: '<a :data-to="JSON.stringify(to)"><slot /></a>' },
    StudyCardsFace: { props: ['standing'], template: '<p data-testid="study-card-state">{{ standing }}</p>' },
    StudyEditCard: true,
  },
};

/** What the server gets, as [path, body or query], and what it answers. */
let sent: Array<[string, Record<string, unknown>]>;
let answers: Record<string, (body: Record<string, unknown>) => unknown>;
beforeEach(() => {
  sent = [];
  answers = {};
  openMenu.value = null;
  vi.stubGlobal('$fetch', async (path: string, { body = {}, query = {} } = {}) => {
    const name = path.replace(/^\/v1\/user\/(study\/)?/, '');
    sent.push([name, { ...body, ...query }]);
    return answers[name]?.({ ...body, ...query });
  });
});

const review = (id: string, rating: number, interval: number, more: Partial<ExportedReview> = {}): ExportedReview => ({
  id,
  at: Number(id),
  rating,
  interval,
  ms: 3000,
  state: 2,
  segment: null,
  origin: 'web',
  ...more,
});

const detail = (more: Partial<CardDetail> = {}): CardDetail => ({
  card: studyCard(undefined, { schedule: reviewSchedule() }),
  standing: 'young',
  slipping: false,
  dueIn: 0,
  addedAt: 5,
  addedFrom: 'list',
  recall: 0.914,
  memory: {
    goal: 0.9,
    now: 10,
    curve: [
      [0, 1],
      [20, 0.8],
    ],
  },
  position: null,
  scenes: 12,
  reviews: [review('1', 3, 4)],
  ...more,
});

describe('a row', () => {
  const card: ListedCard = {
    key: '1:たべる:reading',
    headword: '食べる',
    reading: 'たべる',
    furigana: [{ text: '食', ruby: 'た' }, { text: 'べる' }],
    meaning: 'to eat',
    standing: 'young',
    slipping: false,
    lapses: 6,
    deck: 1,
    dueIn: 3,
  };
  const render = (more: Partial<ListedCard> = {}, props: { place?: string; picking?: boolean } = {}) =>
    mount(Row, { props: { card: { ...card, ...more }, selected: false, ...props }, global });
  const marks = (row: ReturnType<typeof render>) =>
    row.findAll('[role="img"]').map((mark) => mark.attributes('aria-label'));

  test('says its word, what it means, when it comes back and how it is going', () => {
    const said = (more: Partial<ListedCard> = {}) => render(more).find('a').text();
    expect(said()).toMatch(/^食べる\s*たべる\s*to eat\s*in 3 days\s*Young$/);
    expect(said({ standing: 'known', dueIn: null })).toMatch(/—\s*Already knew it$/);
    // Once, where the others say when they come back.
    expect(said({ standing: 'paused', dueIn: null })).toMatch(/to eat\s*Suspended$/);
    // A reading that is the word says nothing.
    expect(said({ headword: 'そんな', reading: 'そんな' })).toMatch(/^そんな\s*to eat/);
  });

  test('marks one that is forgotten often', () => {
    expect(marks(render())).toEqual([]);
    expect(marks(render({ slipping: true }))).toEqual(['Leech']);
  });

  test('can be picked, unless it is of their Anki, where it is changed', () => {
    expect(render().find('input').exists()).toBe(true);
    expect(render({ key: 'anki:77', deck: 9 }).find('input').exists()).toBe(false);
  });

  test('its link keeps the list and adds the card', () => {
    expect(JSON.parse(render().find('a').attributes('data-to') ?? '')).toEqual({
      query: { sort: 'lapses', card: '1:たべる:reading' },
    });
  });

  test('a finger that stays on it picks it, and then the ones that are touched are picked', async () => {
    vi.useFakeTimers();
    const touch = async (row: ReturnType<typeof render>, ms: number) => {
      vi.advanceTimersByTime(1);
      const link = row.find('a').element;
      link.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' }));
      vi.advanceTimersByTime(ms);
      link.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch' }));
      const click = new MouseEvent('click', { cancelable: true, bubbles: true });
      link.dispatchEvent(click);
      return click.defaultPrevented;
    };
    const row = render();
    expect(await touch(row, 50)).toBe(false);
    expect(row.emitted('update:selected')).toBeUndefined();
    expect(await touch(row, 600)).toBe(true);
    expect(row.emitted('update:selected')).toEqual([[true]]);

    const other = render({}, { picking: true });
    expect(await touch(other, 50)).toBe(true);
    expect(other.emitted('update:selected')).toEqual([[true]]);
    const theirs = render({ key: 'anki:77' }, { picking: true });
    expect(await touch(theirs, 50)).toBe(false);
    vi.useRealTimers();
  });
});

describe('the reviews', () => {
  const show = (reviews: CardReview[], inAnki = false) => mount(History, { props: { reviews, inAnki }, global });
  const cells = (reviews: ExportedReview[]) =>
    show(reviews)
      .findAll('tbody tr')
      .map((row) => [
        ...row.findAll('td').map((cell) => cell.text()),
        ...row.findAll('[role="img"]').map((mark) => mark.attributes('aria-label')),
      ]);

  test('tell every kind of answer in the words of the review, the latest first', () => {
    expect(
      cells([
        review('1', 0, 30, { origin: 'import' }),
        review('2', 3, 4, { origin: 'anki' }),
        review('3', 1, -600),
        review('4', 2, 1),
        review('5', 0, 0),
        review('6', 4, 60, { ms: 0 }),
      ]),
    ).toEqual([
      ['day 6', 'Easy', '2 months', ''],
      ['day 5', 'Forgotten', '', ''],
      ['day 4', 'Hard', '1 day', '3 sec'],
      ['day 3', 'Again', '10 min', '3 sec'],
      ['day 2', 'Good', '4 days', '3 sec', 'in Anki'],
      ['day 1', 'Already learned', '1 month', '', 'imported'],
    ]);
  });

  test('say how many there were and what they took, without what was not an answer', () => {
    const table = show([review('1', 0, 30), review('2', 3, 4), review('3', 3, 9, { ms: 60_000 })]);
    expect(table.find('[data-testid="study-card-reviews"]').text()).toBe('2 · 1 min');
  });

  test('of a long one begin with the latest eight', async () => {
    const table = show(Array.from({ length: 25 }, (_, i) => review(String(i + 1), 3, 4)));
    expect(table.findAll('tbody tr')).toHaveLength(8);

    const all = table.find('[data-testid="study-card-history-all"]');
    expect(all.text()).toBe('Show all 25');
    await all.trigger('click');
    expect(table.findAll('tbody tr')).toHaveLength(25);
    expect(table.find('[data-testid="study-card-history-all"]').exists()).toBe(false);
  });
});

describe('how well it is remembered', () => {
  const show = (more: Partial<CardDetail> = {}) => {
    const shown = detail(more);
    return mount(Memory, { props: { detail: shown, schedule: shown.card.schedule }, global });
  };
  const at = (panel: ReturnType<typeof show>, name: string) => panel.find(`[data-testid="study-card-${name}"]`);
  const facts = (panel: ReturnType<typeof show>) =>
    Object.fromEntries(
      at(panel, 'facts')
        .findAll('dt')
        .map((name, i) => [name.text(), at(panel, 'facts').findAll('dd')[i]?.text()]),
    );

  test('is a number for today and a curve since the first answer, which says any other day', async () => {
    const panel = show();
    expect(at(panel, 'recall').text()).toBe('91% today');
    const plot = panel.find('.card-memory__plot');
    vi.spyOn(plot.element, 'getBoundingClientRect').mockReturnValue({ left: 100, width: 200 } as DOMRect);
    await plot.trigger('pointermove', { clientX: 200 });
    expect(at(panel, 'recall').text()).toBe('90% on day 10');
    await plot.trigger('pointerleave');
    expect(at(panel, 'recall').text()).toBe('91% today');
  });

  test('comes with what its next date is made from', () => {
    const schedule = reviewSchedule({ intervalDays: 20, stability: 20, difficulty: 5.5, lapses: 3 });
    expect(facts(show({ dueIn: 3, card: studyCard(undefined, { schedule }) }))).toEqual({
      Due: 'in 3 days',
      Interval: '20 days',
      Lapses: '3',
      Stability: '20 days',
      // As Anki counts it: 1 is 0 % and 10 is 100 %.
      Difficulty: '50%',
      Added: 'day 5',
    });
  });

  test('says that it is being learned, or that it has no answer yet, with its place in the line', () => {
    const learning = show({ standing: 'learning', recall: null, reviews: [review('1', 1, -600)] });
    expect(learning.text()).toContain('Still learning it');
    expect(at(learning, 'curve').exists()).toBe(false);

    const fresh = show({ standing: 'new', recall: null, memory: null, reviews: [], position: 14 });
    expect(fresh.text()).toContain('Not reviewed yet');
    expect(facts(fresh)).toEqual({ Added: 'day 5', Position: '14' });
  });

  test('offers another scene for one that is forgotten often', async () => {
    const panel = show({ slipping: true });
    expect(at(panel, 'slipping').text()).toContain('Leech');
    await at(panel, 'change-scene').trigger('click');
    expect(panel.emitted('scenes')).toHaveLength(1);
    expect(at(show({ slipping: true, standing: 'removed' }), 'change-scene').exists()).toBe(false);
  });
});

/** The frame that draws a card as Anki does. */
const AnkiCard = {
  name: 'StudyAnkiCard',
  props: ['card', 'revealed', 'looking', 'keys'],
  emits: ['play'],
  template: '<i />',
};

describe('a card of their Anki', () => {
  const theirs = (more: Partial<AnkiCardDetail> = {}): AnkiCardDetail => ({
    key: 'anki:77',
    headword: '食べる',
    reading: 'たべる',
    furigana: null,
    meaning: 'to eat',
    standing: 'mature',
    slipping: true,
    lapses: 2,
    dueIn: 4,
    schedule: reviewSchedule({ intervalDays: 45, stability: 62, difficulty: 1, lapses: 2 }),
    recall: 0.9,
    memory: {
      goal: 0.9,
      now: 10,
      curve: [
        [1, 1],
        [10, 0.9],
        [20, 0.8],
      ],
    },
    position: null,
    addedAt: 5,
    reviews: [review('1', 3, 4, { origin: 'anki' }), review('2', 3, 45)],
    drawn: null,
    own: null,
    ...more,
  });
  const drawn = {
    cards: [deckCard(77, { sounds: { front: ['taberu.mp3'], back: [] } })],
    rules: [RULES],
    styles: { plain: '.card { color: teal }' },
    pass: 'pass-1',
  };
  async function open(shown: AnkiCardDetail) {
    answers['cards/detail'] = () => shown;
    const dialog = mount(Detail, {
      props: { cardKey: null, details: useCardDetails(ref(0)), actions: useCardActions(vi.fn()), decks: [] },
      global: { ...global, stubs: { ...global.stubs, StudyAnkiCard: AnkiCard } },
    });
    await dialog.setProps({ cardKey: shown.key });
    await flushPromises();
    return dialog;
  }
  const at = (dialog: Awaited<ReturnType<typeof open>>, name: string) =>
    dialog.find(`[data-testid="study-card-${name}"]`);

  test('is seen as it is there, with its sounds, how it goes, and where it is changed', async () => {
    const dialog = await open(theirs({ drawn }));
    const card = dialog.findComponent(AnkiCard);
    expect(card.props()).toMatchObject({ card: { key: '77', folder: 'https://cards.test/d/pass-1/' }, revealed: '' });
    // Closes the window and goes to the next one from inside the card too. Its page knows the keys in lower case.
    expect(card.props('keys')).toEqual(['escape', 'arrowleft', 'arrowright']);
    card.vm.$emit('play', 'https://cards.test/d/pass-1/taberu.mp3');
    expect(play).toHaveBeenCalledExactlyOnceWith(['https://cards.test/d/pass-1/taberu.mp3']);
    expect(at(dialog, 'facts').text()).toBe(
      [
        'Due',
        'in 4 days',
        'Interval',
        '1.5 months',
        'Lapses',
        '2',
        'Stability',
        '2 months',
        'Difficulty',
        '0%',
        'Added',
        'day 5',
      ].join(''),
    );
    expect(at(dialog, 'state').text()).toBe('Mature');
    expect(at(dialog, 'recall').text()).toBe('90% today');
    expect(at(dialog, 'curve').exists()).toBe(true);
    // The whole of its history, without saying of each answer that it is from Anki.
    expect(at(dialog, 'reviews').text()).toBe('2 · 6 sec');
    expect(at(dialog, 'history').findAll('tbody tr')).toHaveLength(2);
    expect(at(dialog, 'history').find('[role="img"]').exists()).toBe(false);
    expect(dialog.text()).toContain('Edit, suspend or delete this card in Anki');
    // Nothing of what is done with a card of here, also when it is often forgotten.
    expect(at(dialog, 'slipping').text()).toBe('Leech');
    for (const name of ['edit', 'suspend', 'known', 'remove', 'move', 'restart', 'more', 'change-scene']) {
      expect(at(dialog, name).exists()).toBe(false);
    }
    expect(at(dialog, 'search').exists()).toBe(true);
  });

  test('that is not here yet is its word, and says that it will come', async () => {
    const fresh = { recall: null, memory: null, reviews: [], position: 1_200, schedule: newSchedule(5) };
    const dialog = await open(theirs({ standing: 'new', lapses: 0, dueIn: null, slipping: false, ...fresh }));
    expect(dialog.findComponent(AnkiCard).exists()).toBe(false);
    expect(at(dialog, 'in-anki-word').text()).toContain('to eat');
    expect(dialog.text()).toContain('Its card will come from Anki when it is due');
    expect(at(dialog, 'facts').text()).toBe('Addedday 5Position1200');
    expect(at(dialog, 'history').exists()).toBe(false);
  });

  test('leads to the one they have here of the same word, which waits', async () => {
    const dialog = await open(theirs({ own: '1:たべる:reading' }));
    await at(dialog, 'own').trigger('click');
    expect(dialog.emitted('open')).toEqual([['1:たべる:reading']]);
  });

  test('one that is there no more says so', async () => {
    const dialog = await open(theirs());
    answers['cards/detail'] = () => {
      throw Object.assign(new Error('gone'), { status: 404 });
    };
    await dialog.setProps({ cardKey: 'anki:78' });
    await flushPromises();
    expect(dialog.find('[role="alert"]').text()).toBe(studyI18n.t('study.cards.gone'));
  });
});

describe('a card', () => {
  const EditCard = { props: ['open'], emits: ['save', 'close'], template: '<i v-if="open" class="edit" />' };
  const Scenes = { props: ['open', 'own'], emits: ['choose'], template: '<i v-if="open" class="scenes" />' };
  const decks = [studyDeck({ id: 1 }), studyDeck({ id: 2, name: 'Immersion' })];

  async function open(shown: CardDetail, props: Record<string, unknown> = {}) {
    answers['cards/detail'] = () => shown;
    const actions = useCardActions(vi.fn());
    const dialog = mount(Detail, {
      props: { cardKey: null, details: useCardDetails(ref(0)), actions, decks, ...props },
      global: {
        ...global,
        stubs: {
          ...global.stubs,
          StudyAnkiCard: AnkiCard,
          StudyEditCard: EditCard,
          StudyCardsScenePicker: Scenes,
          StudyCardsWordPicker: true,
        },
      },
    });
    await dialog.setProps({ cardKey: shown.card.key });
    await flushPromises();
    return dialog;
  }
  const offers = (dialog: Awaited<ReturnType<typeof open>>) =>
    dialog
      .findAll('.card-window__actions [data-testid]:not([data-testid="study-card-more"])')
      .map((one) => one.attributes('data-testid')?.replace('study-card-', ''));
  const more = ['search', 'deck'];
  const last = ['ignore-word', 'move'];

  test.each([
    [
      'for today',
      detail({ dueIn: 0 }),
      ['edit', 'scenes', 'suspend', 'known', ...more, 'later', ...last, 'restart', 'remove'],
    ],
    [
      'for another day',
      detail({ dueIn: 3 }),
      ['edit', 'scenes', 'suspend', 'known', ...more, ...last, 'restart', 'remove'],
    ],
    [
      'new',
      detail({ card: studyCard(), standing: 'new', dueIn: null, reviews: [] }),
      ['edit', 'scenes', 'suspend', 'known', ...more, 'later', ...last, 'remove'],
    ],
    [
      'new and left for tomorrow',
      detail({ card: studyCard(), standing: 'new', dueIn: 1, reviews: [] }),
      ['edit', 'scenes', 'suspend', 'known', ...more, ...last, 'remove'],
    ],
    [
      'paused',
      detail({ standing: 'paused', dueIn: null }),
      ['edit', 'scenes', 'resume', 'known', ...more, ...last, 'restart', 'remove'],
    ],
    [
      'known by what the reader said',
      detail({ standing: 'known', dueIn: null }),
      ['edit', 'scenes', 'resume', ...more, ...last, 'restart', 'remove'],
    ],
    [
      'marked known without a card yet',
      detail({ standing: 'known', dueIn: null, addedFrom: null, reviews: [] }),
      ['resume', 'search', 'ignore-word'],
    ],
    ['deleted', detail({ standing: 'removed', dueIn: null }), ['restore', 'search']],
    ['to come', detail({ standing: 'next', dueIn: null, reviews: [] }), ['known', 'ignore', 'search']],
  ])('%s offers what makes sense', async (_, shown, names) => {
    expect(offers(await open(shown))).toEqual(names);
  });

  test('says how many scenes its word has, and none when there is none', async () => {
    const scenesOf = async (shown: CardDetail) => {
      const button = (await open(shown)).find('[data-testid="study-card-scenes"]');
      return button.exists() ? button.text() : null;
    };
    expect(await scenesOf(detail())).toBe('12 scenes');
    expect(await scenesOf(detail({ scenes: 1 }))).toBe('Scene');
    expect(await scenesOf(detail({ scenes: 0, card: studyCard(undefined, { scene: null }) }))).toBeNull();
  });

  test('the keys go to the ones around it, unless something else is open', async () => {
    const onStep = vi.fn();
    const dialog = await open(detail(), { before: true, after: false, onStep });
    const press = (key: string, more: KeyboardEventInit = {}) =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key, ...more }));
    press('ArrowRight');
    press('ArrowLeft', { altKey: true });
    openMenu.value = 'nd-study-card-more';
    press('ArrowLeft');
    openMenu.value = null;
    await dialog.find('[data-testid="study-card-edit"]').trigger('click');
    press('ArrowLeft');
    expect(onStep).not.toHaveBeenCalled();

    dialog.findComponent(EditCard).vm.$emit('close');
    await flushPromises();
    press('ArrowLeft');
    expect(onStep).toHaveBeenCalledExactlyOnceWith(-1);
    dialog.unmount();
    press('ArrowLeft');
    expect(onStep).toHaveBeenCalledOnce();
  });

  test('keeping the scene on screen saves which one it is', async () => {
    const shown = detail();
    const dialog = await open(shown);
    await dialog.find('[data-testid="study-card-edit"]').trigger('click');
    dialog.findComponent(EditCard).vm.$emit('save', { meaning: 'to eat', note: null, pinned: true });
    await flushPromises();

    expect(sent.find(([name]) => name === 'cards')?.[1]).toEqual({
      key: shown.card.key,
      meaning: 'to eat',
      note: null,
      pinned: true,
      segment: shown.card.scene?.segment.publicId,
      reader: 7,
      existing: true,
    });
    expect(dialog.find('.edit').exists()).toBe(false);
  });

  test('a scene is pinned and let go', async () => {
    const shown = detail();
    const dialog = await open(shown);
    for (const chosen of [scene('scene-9'), null]) {
      await dialog.find('[data-testid="study-card-scenes"]').trigger('click');
      dialog.findComponent(Scenes).vm.$emit('choose', chosen);
      await flushPromises();
    }

    const edits = sent.filter(([name]) => name === 'cards').map(([, body]) => body);
    expect(edits).toEqual([
      { key: shown.card.key, segment: 'scene-9', pinned: true, reader: 7, existing: true },
      { key: shown.card.key, pinned: false, own: false, reader: 7, existing: true },
    ]);
  });

  describe('that came in a file from Anki', () => {
    const cameWith = (card: Partial<StudyCard> = {}, more: Partial<CardDetail> = {}) =>
      detail({
        card: studyCard(card.key, { schedule: reviewSchedule(), look: ankiLook(), deck: 2, ...card }),
        ...more,
      });
    beforeEach(() => {
      answers['note-types/1'] = () => noteType();
    });

    test('is seen as it was there, with its sounds, and has nothing that changes how it looks', async () => {
      const dialog = await open(cameWith({}, { slipping: true, own: ownScene() }));
      const card = dialog.findComponent(AnkiCard);
      expect(card.props()).toMatchObject({
        card: { front: '<b>食べる</b>', folder: 'https://cards.test/d/look.1/' },
        revealed: '',
        looking: '',
      });
      card.vm.$emit('play', 'https://cards.test/d/look.1/taberu.mp3');
      expect(play).toHaveBeenCalledExactlyOnceWith(['https://cards.test/d/look.1/taberu.mp3']);
      expect(offers(dialog)).toEqual(['suspend', 'known', ...more, 'later', ...last, 'restart', 'remove']);
      expect(dialog.find('[data-testid="study-card-change-scene"]').exists()).toBe(false);
      expect(dialog.find('.drawn-card__foot').text()).toBe('YoungImmersion');
    });

    test('has nothing that is done with a word when it is of none', async () => {
      const dialog = await open(cameWith({ key: 'note:hr3x1kw0.1', scene: null }));
      expect(dialog.findComponent(AnkiCard).exists()).toBe(true);
      expect(offers(dialog)).toEqual(['suspend', 'deck', 'later', 'restart', 'remove']);
    });

    test('is ours when what draws it is gone', async () => {
      answers['note-types/1'] = () => {
        throw Object.assign(new Error('gone'), { status: 404 });
      };
      const dialog = await open(cameWith());
      expect(dialog.findComponent(AnkiCard).exists()).toBe(false);
      expect(offers(dialog)).toContain('edit');
    });
  });

  test('goes back to the scene it brought from Anki', async () => {
    const dialog = await open({ ...detail(), own: ownScene() });
    await dialog.find('[data-testid="study-card-scenes"]').trigger('click');
    const picker = dialog.findComponent(Scenes);
    expect(picker.props('own')).toEqual(ownScene());
    picker.vm.$emit('choose', 'own');
    await flushPromises();
    expect(sent.find(([name]) => name === 'cards')?.[1]).toMatchObject({ pinned: false, own: true });
  });
});

describe('choosing a scene', () => {
  const open = async (pinned: boolean, props: Record<string, unknown> = {}) => {
    const picker = mount(ScenePicker, {
      props: { open: false, card: studyCard(undefined, { pinned }), saving: false, ...props },
      global,
    });
    await picker.setProps({ open: true });
    await flushPromises();
    return picker;
  };
  const page = (first: number, count: number) => Array.from({ length: count }, (_, i) => scene(`other-${first + i}`));

  test('starts with the one on the card and asks for others without repeating any', async () => {
    answers.scenes = ({ exclude }) => ({ scenes: page((exclude as string[]).length, sent.length === 1 ? 6 : 2) });
    const picker = await open(false);
    expect(picker.findAll('li')).toHaveLength(7);

    await picker.find('[data-testid="study-scenes-more"]').trigger('click');
    await flushPromises();

    expect(sent.map(([, body]) => (body.exclude as string[]).length)).toEqual([1, 7]);
    expect(picker.findAll('li')).toHaveLength(9);
    expect(picker.find('[data-testid="study-scenes-more"]').exists()).toBe(false);
  });

  test('says which one is always shown, and lets it go', async () => {
    answers.scenes = () => ({ scenes: page(1, 1) });
    const picker = await open(true);
    expect(picker.findAll('li')[0]?.text()).toContain('Always shown');

    await picker.findAll('li')[1]?.find('[data-testid="study-scene-pin"]').trigger('click');
    await picker.find('[data-testid="study-scene-unpin"]').trigger('click');
    expect(picker.emitted('choose')).toEqual([[scene('other-1')], [null]]);
  });

  test('the one the card brought goes first, whether it shows it or not', async () => {
    answers.scenes = () => ({ scenes: page(1, 1) });
    const shown = await open(false, { card: cardOfTheirs() });
    const [theirs, other] = shown.findAll('li');
    expect(theirs?.text()).toContain('猫はパンを食べた。');
    expect(theirs?.text()).toContain('Always shown');
    expect(theirs?.find('img').attributes('src')).toBe('/d/own.v1.pass/picture-1.jpg');
    expect(other?.find('[data-testid="study-scene-pin"]').exists()).toBe(true);
    await shown.find('[data-testid="study-scene-unpin"]').trigger('click');
    expect(shown.emitted('choose')).toEqual([[null]]);

    const hidden = await open(true, { own: ownScene({ picture: null }) });
    expect(hidden.findAll('li')).toHaveLength(3);
    expect(hidden.findAll('li')[0]?.find('img').exists()).toBe(false);
    await hidden.findAll('li')[0]?.find('[data-testid="study-scene-pin"]').trigger('click');
    expect(hidden.emitted('choose')).toEqual([['own']]);
  });
});

describe('another word for a card', () => {
  const word = (wordId: number, headword: string) => ({ wordId, headword, reading: null, gloss: '' });

  async function open(move: CardActions['move'] | (() => Promise<void>) = async () => {}) {
    const card = studyCard('1358280:たべる:reading');
    const picker = mount(WordPicker, { props: { open: false, card, move: move as () => Promise<void> }, global });
    await picker.setProps({ open: true });
    await flushPromises();
    return picker;
  }
  const options = (picker: Awaited<ReturnType<typeof open>>) =>
    picker.findAll('[data-testid="study-word-option"]').map((option) => option.text());

  test('starts with the other words written or read the same, never with its own', async () => {
    const own = word(1358280, '食べる');
    answers['vocabulary/search'] = ({ q }) => ({ words: q === 'たべる' ? [own, word(2, '喰べる')] : [own] });
    const picker = await open();

    expect(sent.map(([, body]) => body.q)).toEqual(['食べる', 'たべる']);
    expect(options(picker)).toEqual(['喰べる']);
  });

  test('takes romaji and katakana', async () => {
    answers['vocabulary/search'] = ({ q }) => ({ words: q === 'はし' ? [word(3, '橋')] : [] });
    const picker = await open();
    for (const typed of ['hashi', 'ハシ']) {
      await picker.find('input').setValue('');
      await vi.waitFor(() => expect(options(picker)).toEqual([]));
      await picker.find('input').setValue(typed);
      await vi.waitFor(() => expect(options(picker)).toEqual(['橋']));
    }
  });

  test('says so when the word has a card already, and stays open', async () => {
    answers['vocabulary/search'] = () => ({ words: [word(2, '食う')] });
    const picker = await open(async () => {
      throw Object.assign(new Error('conflict'), { status: 409 });
    });
    await picker.find('[data-testid="study-word-option"]').trigger('click');
    await flushPromises();

    expect(picker.find('[role="alert"]').text()).toBe(
      'You already have a card for 食う. If it is not in the list, look under Deleted.',
    );
    expect(picker.emitted('close')).toBeUndefined();
  });
});
