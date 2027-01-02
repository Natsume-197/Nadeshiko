// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { nextTick, ref, shallowRef } from 'vue';
import type { AnkiDeckView } from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { AnkiKeptDeck } from '@brigadasos/nadeshiko-shared/ankiKept';
import { WORD_KINDS } from '@brigadasos/nadeshiko-shared/studyApi';
import { deckView, deckWith } from '../../../../test/anki-deck-server';
import { importedByNuxt, studyComponents, studyStubs } from '../../../../test/study-components';
import { NOON, settings, studyDeck, studySource, summary } from '../../../../test/study-fixtures';
import { studyI18n, studyI18nPlugin } from '../../../../test/study-i18n';
import * as news from '~/composables/useAnkiDeckNews';
import { useKeptShares } from '~/composables/useKeepDeck';
import * as cardProfiles from '~/composables/useCardProfiles';
import * as deckActions from '~/composables/useDeckActions';
import * as dragging from '~/composables/useDragOrder';
import * as hovering from '~/composables/useHoverIntent';
import * as sourceChoices from '~/composables/useSourceChoices';
import * as counting from '~/composables/useSourceCount';
import * as studyChoices from '~/composables/useStudyChoices';
import * as names from '~/composables/useStudySourceName';
import type { StudyDeck, StudyOptions, StudySource } from '~/utils/study';
import { decksOf } from '~/utils/studyDecks';
import Table from './Table.vue';
import Windows from './Windows.vue';

vi.mock('~/utils/apiError', () => ({ handleApiError: vi.fn() }));
importedByNuxt(news, cardProfiles, deckActions, dragging, hovering, sourceChoices, counting, studyChoices, names);
/** The Anki of who reads: the decks that it has said it has. */
const known = ref<{ names: string[] } | null>({ names: ['Mining::日本語'] });
vi.stubGlobal('useKnownAnkiDeck', () => ({ known }));
vi.stubGlobal('useKeptShares', useKeptShares);
vi.stubGlobal('useState', (_: string, init: () => unknown) => ref(init()));
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({
  formatNumber: (value: number) => value.toLocaleString('en'),
  formatPercent: (part: number) => `${Math.round(part * 100)}%`,
  formatRelativeTime: () => '3 hours ago',
}));
vi.stubGlobal('useMediaName', () => ({ mediaName: ({ nameEn }: { nameEn: string }) => nameEn }));
vi.stubGlobal('useLocalePath', () => (path: string) => path);
/** The AniList or MyAnimeList of who reads. */
const tracker = ref<{ connection: { provider: string } | null } | null>(null);
vi.stubGlobal('useTrackerSync', () => ({ state: tracker, load: vi.fn() }));
vi.stubGlobal('usePhone', () => ref(false));
vi.stubGlobal('useCardTemplates', () => ({ offered: [] }));
vi.stubGlobal('usePostHog', () => undefined);
const said: Array<[message: string, action?: string]> = [];
let run: (() => unknown) | undefined;
vi.stubGlobal('useActionToast', () => (message: string, action?: string, then?: () => unknown) => {
  said.push(action ? [message, action] : [message]);
  run = then;
});
let total = 1_498;
vi.stubGlobal('$fetch', async () => {
  const kinds = Object.fromEntries(WORD_KINDS.map((kind) => [kind, kind === 'pronoun' ? 0 : 10]));
  return { sources: [{ all: 1_560, total, left: 603, known: 957, kinds, understood: 62 }], total, left: 603 };
});

const media = {
  publicId: 'bocchi',
  slug: 'bocchi-the-rock',
  nameEn: 'BOCCHI',
  nameJa: '',
  nameRomaji: '',
  coverUrl: 'c.webp',
  category: 'ANIME',
  episodes: 12,
  film: false,
};
const BOCCHI = studySource({
  id: 21,
  kind: 'media',
  list: undefined,
  media,
  words: { all: 3_276, total: 3_276, known: 300, mature: 1_000, young: 96, left: 1_700, out: 72 },
});
const N5 = studySource({ id: 22, words: { all: 700, total: 313, known: 0, mature: 0, young: 0, left: 313, out: 0 } });
/** Studied one episode at a time, with a list that says they have watched the four first ones. */
const BY_EPISODE = {
  ...BOCCHI,
  episodes: { now: 5, first: 1, last: 12, list: 5 },
  options: { ...BOCCHI.options, byEpisode: true },
};
const IMMERSION = studyDeck({ id: 3, name: 'Immersion', sources: [BOCCHI, N5] });

const HIRAGANA = studySource({
  id: 23,
  kind: 'kanji',
  list: undefined,
  kanji: { name: 'Hiragana', unit: 'kana', characters: 'あいうえお', skill: 'recognition' },
  kana: { learned: 12, total: 104 },
});

const at = (page: ReturnType<typeof mount>, id: string) => page.find(`[data-testid="${id}"]`);
const read = (page: ReturnType<typeof mount>, id: string) => at(page, id).text().replace(/\s+/g, ' ');
const global = {
  plugins: [studyI18nPlugin],
  components: studyComponents,
  stubs: { ...studyStubs, StudyDecksInStep: true },
};

enableAutoUnmount(afterEach);
beforeEach(() => {
  said.length = 0;
  total = 1_498;
  known.value = { names: ['Mining::日本語'] };
  tracker.value = { connection: null };
  vi.clearAllMocks();
});

describe('the table', () => {
  function table(
    decks: StudyDeck[],
    { open = [3], plus = true, anki = [] as AnkiDeckView[], left = [] as AnkiKeptDeck[], options = {} } = {},
  ) {
    return mount(Table, {
      attachTo: document.body,
      props: {
        decks: decksOf({ decks }, anki, left),
        summary: summary({ decks, plus }),
        settings: settings({ options: options as never }),
        isOpen: (id: number) => open.includes(id),
        busy: false,
        coming: false,
      },
      global,
    });
  }

  test('says once what the three numbers are, and has a deck in each row', () => {
    const today = { fresh: 10, learning: 0, due: 34, minutes: 9 };
    const page = table([{ ...IMMERSION, today }, studyDeck({ id: 2 })]);
    expect(page.findAll('.decks__head p').map((name) => name.text())).toEqual(['New', 'Learning', 'Review']);
    expect(page.findAll('.deck__name').map((name) => name.text())).toEqual(['Immersion', 'JLPT N5']);
    expect(
      at(page, 'study-deck-3')
        .findAll('.deck__count')
        .map((one) => one.classes().at(-1)),
    ).toEqual(['is-fresh', 'is-zero', 'is-due']);
  });

  test('a deck that has nothing shows what it has when it is pressed', async () => {
    const page = table([studyDeck({ id: 3, sources: [], cards: 0 })], { open: [] });
    await at(page, 'study-deck-start').trigger('click');
    expect(page.emitted('toggle')).toHaveLength(1);
    expect(said).toEqual([]);
  });

  test('a deck with more words, once the ones of today are done, says so and offers them', async () => {
    const today = { fresh: 0, learning: 0, due: 0, minutes: 0 };
    const page = table([{ ...IMMERSION, today, more: true }]);
    await page.setProps({ summary: { ...page.props('summary'), counts: { ...summary().counts, newDone: 10 } } });
    await at(page, 'study-deck-start').trigger('click');
    expect(said).toEqual([["You've had your 10 new words for today", '10 more words']]);
    run?.();
    await at(page, 'study-deck-menu-3').trigger('click');
    await at(page, 'study-deck-more').trigger('click');
    expect(page.emitted('more')?.map(([deck, count]) => [(deck as StudyDeck).id, count])).toEqual([
      [3, 10],
      [3, 10],
    ]);
  });

  test('a deck offers no more while it has new words, nor when it has none left', async () => {
    const none = { fresh: 0, learning: 0, due: 0, minutes: 0 };
    const page = table([
      { ...IMMERSION, today: { ...none, fresh: 4 }, more: true },
      studyDeck({ id: 2, today: none, more: false }),
    ]);
    for (const id of [3, 2]) {
      await at(page, `study-deck-menu-${id}`).trigger('click');
      expect(at(page, 'study-deck-more').exists()).toBe(false);
    }
    await at(page, 'study-deck-2').get('[data-testid="study-deck-start"]').trigger('click');
    expect(said).toEqual([['JLPT N5 is done for today']]);
  });

  test('a source says how far its words are, and leads to its page or to its words', () => {
    const page = table([IMMERSION]);
    const [show, list] = [at(page, 'study-source-21'), at(page, 'study-source-22')];
    expect(show.get('.source__facts').text()).toBe('Anime12 episodes3,276 words42%');
    expect(show.get('.source__counts').text()).toBe('1,000 mature96 young300 mastered72 left out1,808 to go');
    expect(show.get('.source__name a').attributes('href')).toBe('/media/bocchi-the-rock');
    expect(list.get('.source__facts').text()).toBe('Word list313 of 700 words0%');
    // Without young ones they are not said, nor the ones known without a card.
    expect(list.get('.source__counts').text()).toBe('0 mature313 to go');
    expect(list.get('.source__name a').attributes('href')).toBe('/srs/cards?filter=next&source=22');
  });

  test('a course of kana counts its kana, not its words', () => {
    const page = table([studyDeck({ id: 3, sources: [HIRAGANA] })]);
    const source = at(page, 'study-source-23');
    expect(source.get('.source__name').text()).toBe('Hiragana');
    expect(source.get('.source__facts').text()).toBe('12 of 104 kana');
    expect(source.find('.source__counts').exists()).toBe(false);
  });

  test('a show that goes one episode at a time says which, and changes it from its menu', async () => {
    tracker.value = { connection: { provider: 'ANILIST' } };
    const page = table([{ ...IMMERSION, sources: [BY_EPISODE, N5] }]);
    const show = at(page, 'study-source-21');
    expect(show.get('.source__name').text()).toBe('BOCCHI');
    expect(show.get('.source__facts').text()).toBe('AnimeEpisode 53,276 words42%');
    expect(show.get('.is-episode').text()).toBe('Episode 5');
    expect(read(page, 'study-episode-list')).toBe('From your AniList');
    // The number there is of the episode, and the page has all of them.
    expect(read(page, 'study-source-words')).toBe('See its words');
    const [less, more] = at(page, 'study-episode').findAll('button');
    await more?.trigger('click');
    await less?.trigger('click');
    expect(page.emitted('episode')?.map((said) => said[2])).toEqual([
      { episode: 6, listAt: 5 },
      { episode: 4, listAt: 5 },
    ]);
    expect(page.findAll('[data-testid="study-episode"]')).toHaveLength(1);
  });

  test('what was chosen by hand goes back to the list', async () => {
    tracker.value = { connection: { provider: 'MAL' } };
    const options = { ...BY_EPISODE.options, episode: 8, listAt: 5 };
    const page = table([{ ...IMMERSION, sources: [{ ...BY_EPISODE, options }] }]);
    expect(at(page, 'study-episode').get('input').element.value).toBe('8');
    expect(read(page, 'study-episode-back')).toBe('From your MyAnimeList: 5');
    await at(page, 'study-episode-back').trigger('click');
    expect(page.emitted('episode')?.[0]?.[2]).toEqual({ episode: null, listAt: null });
  });

  test('without a list it offers to connect one', () => {
    const source = { ...BY_EPISODE, episodes: { ...BY_EPISODE.episodes, now: 1, list: null } };
    const page = table([{ ...IMMERSION, sources: [source] }]);
    expect(read(page, 'study-episode-connect')).toBe('Connect AniList or MyAnimeList');
    expect(at(page, 'study-episode-connect').attributes('href')).toBe('/user/connections');
  });

  test('without Plus it is a show as any other', () => {
    const page = table([{ ...IMMERSION, sources: [BY_EPISODE] }], { plus: false });
    expect(at(page, 'study-source-21').get('.source__facts').text()).toBe('Anime12 episodes3,276 words42%');
    expect(at(page, 'study-episode').exists()).toBe(false);
  });

  test('its sources can be put in another order while they come in one', async () => {
    const page = table([IMMERSION]);
    // The last one cannot go down.
    expect(at(page, 'study-source-22').find('[data-testid="study-source-down"]').exists()).toBe(false);
    await at(page, 'study-source-22').get('[data-testid="study-source-top"]').trigger('click');
    expect(page.emitted('order')?.[0]?.slice(1)).toEqual([[22, 21]]);
  });

  test('the menu puts a deck in another place', async () => {
    const page = table([IMMERSION, studyDeck({ id: 2 }), studyDeck({ id: 1 })], { open: [] });
    expect(at(page, 'study-deck-3').find('[data-testid="study-deck-up"]').exists()).toBe(false);
    await at(page, 'study-deck-1').get('[data-testid="study-deck-top"]').trigger('click');
    await at(page, 'study-deck-1').get('[data-testid="study-deck-up"]').trigger('click');
    await at(page, 'study-deck-3').get('[data-testid="study-deck-down"]').trigger('click');
    expect(page.emitted('orderDecks')).toEqual([[[1, 3, 2]], [[3, 1, 2]], [[2, 3, 1]]]);
  });

  describe('with a mouse', () => {
    const ROW = 60;
    const mouse = (type: string, y: number, target: EventTarget = window) =>
      target.dispatchEvent(
        new PointerEvent(type, { pointerType: 'mouse', button: 0, clientX: 10, clientY: y, bubbles: true }),
      );
    /** Presses the name of the first row, moves that far and lets go. Says whether the click of it went through. */
    function drag(page: ReturnType<typeof table>, by: number, what = 'deck'): boolean {
      page.findAll(`.${what}`).forEach((row, i) => {
        vi.spyOn(row.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, i * ROW, 300, ROW));
      });
      const name = page.get(`.${what}__name`).element;
      mouse('pointerdown', 20, name);
      mouse('pointermove', 20 + by);
      mouse('pointerup', 20 + by);
      return name.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    }
    const three = async () => {
      const page = table([IMMERSION, studyDeck({ id: 2 }), studyDeck({ id: 1 })], { open: [] });
      await nextTick();
      return page;
    };

    test('a deck is dragged from anywhere in its row, and that does not open it', async () => {
      const page = await three();
      expect(drag(page, ROW)).toBe(false);
      expect(page.emitted('orderDecks')).toEqual([[[2, 3, 1]]]);
    });

    test('its sources move by themselves, not with the deck', async () => {
      const page = table([IMMERSION, studyDeck({ id: 2 })]);
      await nextTick();
      drag(page, ROW, 'source');
      expect(page.emitted('order')?.[0]?.slice(1)).toEqual([[22, 21]]);
      expect(page.emitted('orderDecks')).toBeUndefined();
    });

    test('a press that hardly moves is a click', async () => {
      const page = await three();
      const press = vi.fn((event: Event) => event.preventDefault());
      page.get('.deck__name').element.addEventListener('click', press);
      drag(page, 3);
      expect(press).toHaveBeenCalledOnce();
      expect(page.emitted('orderDecks')).toBeUndefined();
    });
  });

  test('a deck alone has nowhere to go', () => {
    const page = table([IMMERSION]);
    expect(at(page, 'study-deck-3').attributes('data-drag')).toBeUndefined();
    expect(at(page, 'study-deck-down').exists()).toBe(false);
  });

  test.each([
    ['in turns', [{ ...IMMERSION, settings: { newOrder: 'turns' as const } }], {}],
    ['at random in all the decks', [IMMERSION], { newOrder: 'random' }],
    ['with only one', [{ ...IMMERSION, sources: [N5] }], {}],
  ])('there is nothing to move %s', (_, decks, options) => {
    const page = table(decks, { options });
    expect(page.findAll('.source[data-drag]')).toHaveLength(0);
    expect(at(page, 'study-source-down').exists()).toBe(false);
  });

  test('a paused source says so, and can go on', async () => {
    const paused = { ...N5, active: false };
    const page = table([{ ...IMMERSION, sources: [paused] }]);
    expect(at(page, 'study-source-22').get('.source__name').text()).toContain('Suspended');
    expect(at(page, 'study-source-pause').exists()).toBe(false);
    await at(page, 'study-source-resume').trigger('click');
    expect(page.emitted('active')).toEqual([[paused, true]]);
  });

  test('without sources it says where its words come from', async () => {
    const page = table(
      [studyDeck({ id: 3, sources: [] }), studyDeck({ id: deckWith(5), anki: 5, sources: [], cards: 0 })],
      { open: [3, deckWith(5)] },
    );
    const words = page.findAll('[data-testid="study-deck-first-source"] small').map((one) => one.text());
    expect(words).toEqual(['Or save words to it from any sentence', 'For now, its words come from Anki']);
    await at(page, 'study-deck-first-source').trigger('click');
    expect(page.emitted('add')).toHaveLength(1);
  });

  test('says of a deck of Anki what puts it right', async () => {
    const decks = [studyDeck({ id: deckWith(5), anki: 5, sources: [], cards: 0 })];
    const page = table(decks, { anki: [deckView({ status: 'paused' })] });
    await at(page, 'anki-deck-resume').trigger('click');
    expect(page.emitted('resumeAnki')?.flat(2)).toMatchObject([{ id: deckWith(5) }]);
    // How many cards it has is told by its own list.
    expect(read(page, 'study-deck-cards')).toBe('See its cards');
    // What it needs first is an Anki to come for it.
    known.value = { names: [] };
    await nextTick();
    expect(at(page, 'anki-deck-resume').exists()).toBe(false);
    expect(at(page, 'anki-deck-connect').attributes('href')).toBe('/srs/settings#anki');
  });

  test.each(['fsrs', 'filtered', 'big', 'missing', 'inside'] as const)(
    'says why a deck of Anki cannot be here (%s), and turns FSRS on there with a press',
    async (why) => {
      const decks = [studyDeck({ id: deckWith(5), anki: 5, sources: [], cards: 0 })];
      const page = table(decks, { anki: [deckView({ status: 'blocked', problems: { blocked: why } })] });
      expect(at(page, 'anki-deck-blocked').text()).toContain(
        studyI18n.t(`ankiDeck.blocked.${why}`, { count: '20,000' }),
      );
      expect(at(page, 'anki-deck-fsrs').exists()).toBe(why === 'fsrs');
      if (why !== 'fsrs') return;
      await at(page, 'anki-deck-fsrs').trigger('click');
      expect(page.emitted('turnOnFsrs')).toHaveLength(1);
      // While nothing goes into Anki it would do nothing.
      await page.setProps({
        decks: decksOf({ decks }, [deckView({ status: 'blocked', problems: { blocked: why }, onHold: true })]),
      });
      expect([at(page, 'anki-deck-fsrs').exists(), at(page, 'anki-deck-hold').exists()]).toEqual([false, true]);
    },
  );

  test('says when the cards of a deck of Anki are about to run out, or have', async () => {
    const deck = studyDeck({ id: deckWith(5), anki: 5, sources: [], cards: 0 });
    const notes = (until: string | null) => {
      const page = table([deck], { anki: [deckView({ until })] });
      return page.find('.anki-notes');
    };
    vi.useFakeTimers({ now: NOON });
    expect(notes('2026-03-16').exists()).toBe(false);
    expect(notes('2026-03-11').text()).toBe(studyI18n.t('ankiDeck.days', { count: 2 }, 2));
    expect(notes(null).text()).toContain(studyI18n.t('ankiDeck.over'));
    vi.useRealTimers();
  });

  test('a deck that is being kept only here waits for its end', () => {
    const deck = studyDeck({ id: deckWith(5), anki: 5, sources: [], cards: 0 });
    const page = table([deck], { anki: [deckView({ leaving: '90', status: 'paused' })] });
    expect(at(page, 'anki-deck-keeping').text()).toBe('Keeping it only here: 0%');
    expect(at(page, 'anki-deck-connect').exists()).toBe(false);
  });

  test('of one that left Anki, says what is still to come and leads to an end of it', async () => {
    const deck = studyDeck({ id: 3, name: 'Mining', sources: [] });
    const page = table([deck, studyDeck({ id: 2 })], { left: [{ id: 90, deck: 3, files: null, full: false }] });
    const note = () => page.find('[data-testid="study-deck-3"] .anki-note');
    expect(page.findAll('.anki-note')).toHaveLength(1);
    expect(note().text()).toContain(studyI18n.t('ankiDeck.kept.title'));
    expect(note().text()).toContain(studyI18n.t('ankiDeck.kept.about'));
    const change = (over: Partial<AnkiKeptDeck>) =>
      page.setProps({
        decks: decksOf({ decks: [deck] }, [], [{ id: 90, deck: 3, files: null, full: false, ...over }]),
      });

    await change({ files: { here: 1_320, all: 1_900 } });
    expect(note().text()).toContain('Your pictures and sounds: 1,320 of 1,900');
    // Nothing comes without an Anki, nor when there is no room.
    known.value = { names: [] };
    await nextTick();
    expect(note().text()).not.toContain(studyI18n.t('ankiDeck.kept.about'));
    expect(at(page, 'anki-deck-connect').exists()).toBe(true);
    await change({ files: { here: 1_320, all: 1_900 }, full: true });
    expect(note().text()).toContain(studyI18n.t('study.import.media.full', { size: '5 GB' }));
    expect(at(page, 'anki-deck-connect').exists()).toBe(false);

    await at(page, 'anki-deck-leave').trigger('click');
    expect(page.emitted('leaveKept')).toMatchObject([[{ id: 3 }]]);
  });

  describe('with several decks of Anki', () => {
    beforeEach(() => void vi.useFakeTimers({ now: NOON }));
    afterEach(() => void vi.useRealTimers());

    const [ONE, OTHER] = [5, 6].map((anki) => studyDeck({ id: deckWith(anki), anki, sources: [], cards: 0 }));
    /** What is said over the rows, and what in each. */
    function said(...views: Array<Partial<AnkiDeckView>>) {
      const anki = views.map((view, i) => deckView({ id: 5 + i, ...view }));
      const page = table([ONE, OTHER] as StudyDeck[], { anki });
      const notes = (where: string) =>
        at(page, where)
          .findAll('.anki-note')
          .map((note) => note.attributes('data-testid'));
      const over = at(page, 'study-decks-notes');
      return {
        page,
        over: over.exists() ? notes('study-decks-notes') : [],
        rows: [5, 6].map((id) => notes(`study-deck-${deckWith(id)}`)),
      };
    }

    test('what they all would say is said once', async () => {
      expect(said({ status: 'asked' }, { status: 'asked' })).toMatchObject({
        over: ['anki-deck-asked'],
        rows: [[], []],
      });
      expect(said({ until: null }, { until: null })).toMatchObject({ over: ['anki-deck-over'], rows: [[], []] });
      const { page, over } = said({ status: 'paused' }, { status: 'paused' });
      expect(over).toEqual(['anki-deck-paused']);
      await at(page, 'anki-deck-resume').trigger('click');
      expect(page.emitted('resumeAnki')?.flat(2)).toMatchObject([{ id: deckWith(5) }, { id: deckWith(6) }]);
    });

    test('and what only one says goes with it', () => {
      expect(said({ status: 'asked' }, {})).toMatchObject({ over: [], rows: [['anki-deck-asked'], []] });
      const problems = { blocked: 'fsrs' as const };
      const each = said({ status: 'blocked', problems }, { status: 'blocked', problems });
      expect(each).toMatchObject({ over: [], rows: [['anki-deck-blocked'], ['anki-deck-blocked']] });
    });

    test('what holds for all their Anki does not wait for the others to say it', () => {
      const problems = { blocked: 'missing' as const };
      const held = said({ status: 'blocked', problems, onHold: true }, { onHold: true });
      expect(held).toMatchObject({ over: ['anki-deck-hold'], rows: [['anki-deck-blocked'], []] });
      known.value = { names: [] };
      const alone = said({ status: 'paused' }, {});
      expect(alone).toMatchObject({ over: ['anki-deck-alone'], rows: [[], []] });
      expect(alone.page.findAll('[data-testid="anki-deck-connect"]')).toHaveLength(1);
      // The one that is being kept only here needs no Anki any more.
      expect(said({ leaving: '90' }, {})).toMatchObject({
        over: [],
        rows: [['anki-deck-keeping'], ['anki-deck-alone']],
      });
    });
  });
});

/** The windows over the page with the data layer as a double: what is asked of it is what counts. */
describe('the windows', () => {
  const study = {
    summary: ref(summary()),
    renameDeck: vi.fn(async (_deck: number, _name: string) => true),
    setDeckSettings: vi.fn(async (_deck: number, _change: object) => true),
    setKanaWriting: vi.fn(async (_deck: number, _source: number, _isOn: boolean) => true),
    setSourceOptions: vi.fn(async (_source: number, _options: object) => true),
    setSourceActive: vi.fn(async (_source: number, _active: boolean) => true),
    removeSource: vi.fn(async (_source: number) => true),
    restoreSource: vi.fn(async (_source: number) => true),
    deleteDeck: vi.fn(
      async (_deck: number, _how: object): Promise<{ anki: string | null } | 'waiting' | null> => ({ anki: null }),
    ),
    restoreDeck: vi.fn(async (_deck: number, _anki: string | null) => true),
  } as never as ReturnType<typeof useStudy>;
  const loadAnki = vi.fn(async () => {});
  function windows(decks: StudyDeck[], anki: AnkiDeckView[] = [], outside = 0, options: Partial<StudyOptions> = {}) {
    const shown = shallowRef(decksOf({ decks }, anki));
    const actions = deckActions.useDeckActions(study, loadAnki);
    const page = mount(Windows, {
      attachTo: document.body,
      props: {
        study,
        actions,
        decks: shown.value,
        settings: settings({ newPerDay: 10, options: options as StudyOptions }),
        outside: () => outside,
      },
      global,
    });
    return {
      page,
      actions,
      deck: (id: number) => shown.value.find((one) => one.id === id) as (typeof shown.value)[number],
    };
  }

  test('a course of kana can be written by hand too, which is saved with the press', async () => {
    const { page, deck } = windows([studyDeck({ id: 4, sources: [HIRAGANA, N5] })]);
    page.vm.source(deck(4), HIRAGANA);
    await flushPromises();
    expect(at(page, 'study-source-save').exists()).toBe(false);
    expect(at(page, 'study-kana-write').attributes('aria-checked')).toBe('false');
    await at(page, 'study-kana-write').trigger('click');
    expect(study.setKanaWriting).toHaveBeenLastCalledWith(4, 23, true);
  });

  test('a show is studied by episode from its settings, saved with the rest', async () => {
    const show = { ...BY_EPISODE, options: BOCCHI.options, episodes: { ...BY_EPISODE.episodes, now: 1, list: null } };
    const { page, deck } = windows([studyDeck({ id: 3, sources: [show] })]);
    page.vm.source(deck(3), show);
    await flushPromises();
    expect(at(page, 'study-episode').exists()).toBe(false);
    await at(page, 'study-source-by-episode').trigger('click');
    await at(page, 'study-episode').get('input').setValue('5');
    expect(study.setSourceOptions).not.toHaveBeenCalled();
    await at(page, 'study-source-save').trigger('click');
    expect(study.setSourceOptions).toHaveBeenLastCalledWith(21, { ...BOCCHI.options, byEpisode: true, episode: 5 });
  });

  test('a list has no episodes to go by', async () => {
    const { page, deck } = windows([IMMERSION]);
    page.vm.source(deck(3), N5);
    await flushPromises();
    expect(at(page, 'study-source-by-episode').exists()).toBe(false);
  });

  test('a deck gets another name', async () => {
    const { page, deck } = windows([IMMERSION]);
    page.vm.rename(deck(3));
    await flushPromises();
    await at(page, 'study-deck-name').setValue(' ');
    expect(at(page, 'study-deck-name-save').attributes('disabled')).toBeDefined();
    await at(page, 'study-deck-name').setValue(' Anime ');
    await page.get('#nd-study-rename').trigger('submit');
    expect(study.renameDeck).toHaveBeenCalledWith(3, 'Anime');
    expect(page.find('[role="dialog"]').exists()).toBe(false);
  });

  test('a show says which title the scenes of its cards come from', async () => {
    const { page, deck } = windows([studyDeck({ id: 3, sources: [BOCCHI] })]);
    page.vm.source(deck(3), BOCCHI);
    await flushPromises();
    const select = at(page, 'study-source-scenes').element as HTMLSelectElement;
    expect([...select.options].map(({ text }) => text)).toEqual([
      'From any title',
      'Only from this title',
      'From any title but this one',
    ]);
    select.selectedIndex = 1;
    await at(page, 'study-source-scenes').trigger('change');
    await at(page, 'study-source-save').trigger('click');
    expect(study.setSourceOptions).toHaveBeenLastCalledWith(BOCCHI.id, { ...BOCCHI.options, scenes: 'only' });
  });

  describe('without Plus', () => {
    beforeEach(() => {
      study.summary.value = summary({ plus: false });
    });
    afterEach(() => {
      study.summary.value = summary();
    });
    async function open(source: StudySource) {
      const { page, deck } = windows([studyDeck({ id: 3, sources: [source] })]);
      page.vm.source(deck(3), source);
      await flushPromises();
      const select = (id: string) => at(page, id).element as HTMLSelectElement;
      return {
        page,
        chosen: () => ['study-source-what', 'study-source-first'].map((id) => at(page, id).attributes('data-value')),
        choose: async (id: string, label: string) => {
          select(id).selectedIndex = [...select(id).options].findIndex(({ text }) => text === label);
          await at(page, id).trigger('change');
          await flushPromises();
        },
        saved: async () => {
          await at(page, 'study-source-save').trigger('click');
          return vi.mocked(study.setSourceOptions).mock.calls.at(-1)?.[1];
        },
      };
    }

    test('what is part of it says so when it is pressed, and nothing changes', async () => {
      const it = await open(BOCCHI);
      expect(it.chosen()).toEqual(['all', 'said']);
      expect(at(it.page, 'study-plus-note').exists()).toBe(false);
      await it.choose('study-source-first', 'Most useful first (Plus)');
      expect(read(it.page, 'study-plus-note')).toContain('“Most useful first” is part of Plus');
      // Any other can be chosen.
      await it.choose('study-source-first', 'As they come up');
      expect(at(it.page, 'study-plus-note').exists()).toBe(false);
      await it.choose('study-source-what', 'Until you understand a percentage');
      expect(at(it.page, 'study-source-cover').exists()).toBe(true);
      expect(await it.saved()).toEqual({ ...BOCCHI.options, what: 'cover', amount: 80, order: 'story' });
    });

    test('going by episode is part of it, and what they had waits', async () => {
      const it = await open(BY_EPISODE);
      expect(at(it.page, 'study-source-by-episode').attributes('aria-checked')).toBe('false');
      await at(it.page, 'study-source-by-episode').trigger('click');
      expect(read(it.page, 'study-plus-note')).toContain('“Study by episode” is part of Plus');
      expect(at(it.page, 'study-episode').exists()).toBe(false);
      expect(await it.saved()).toEqual(BY_EPISODE.options);
    });

    test('what they chose with it waits for it, whatever else they change', async () => {
      const options = { ...BOCCHI.options, what: 'cover', amount: 80 } as const;
      const it = await open({ ...BOCCHI, options });
      expect(it.chosen()).toEqual(['cover', 'said']);
      await at(it.page, 'study-source-kind-noun').trigger('click');
      expect(await it.saved()).toEqual({ ...options, without: ['noun'] });
    });
  });

  test('its settings are the ones of all until it has its own, which can go back', async () => {
    const own = { ...IMMERSION, settings: { newPerDay: 25, slipPause: false } };
    const { page, deck } = windows([own]);
    page.vm.settings(deck(3));
    await flushPromises();
    // What is the same as in the settings is not its own.
    expect(page.findAll('[data-testid="study-default"]').map((one) => one.text())).toEqual(['Default: 10']);
    await at(page, 'study-default').trigger('click');
    expect(study.setDeckSettings).toHaveBeenLastCalledWith(3, { newPerDay: null });
    const number = at(page, 'study-deck-new').get('input');
    await number.setValue('5');
    expect(study.setDeckSettings).toHaveBeenLastCalledWith(3, { newPerDay: 5 });
    // It is a part of the day, which is one for all the decks.
    expect(page.text()).toContain('Out of your 10 a day');
    // Chosen by hand, the usual one follows the settings from then on.
    await number.setValue('10');
    expect(study.setDeckSettings).toHaveBeenLastCalledWith(3, { newPerDay: null });
    const orders = at(page, 'study-deck-new-order');
    (orders.element as HTMLSelectElement).selectedIndex = 1;
    await orders.trigger('change');
    expect(study.setDeckSettings).toHaveBeenLastCalledWith(3, { newOrder: 'turns' });
    // There is only one design to choose from.
    expect(at(page, 'study-deck-design').exists()).toBe(false);
  });

  test('one that came in a file from Anki looks as it did there until they choose another design', async () => {
    const profiles = [{ id: 4, name: 'Kanji', look: {} }];
    const design = async (over: Partial<StudyDeck>, options: Partial<StudyOptions> = {}) => {
      const { page, deck } = windows([studyDeck({ id: 3, looks: true, ...over })], [], 0, options);
      page.vm.settings(deck(3));
      await flushPromises();
      const select = at(page, 'study-deck-profile');
      const choose = async (at: number) => {
        (select.element as HTMLSelectElement).selectedIndex = at;
        await select.trigger('change');
        return vi.mocked(study.setDeckSettings).mock.lastCall;
      };
      return { names: select.findAll('option').map((one) => one.text()), at: select.attributes('data-value'), choose };
    };
    const asThere = await design({});
    expect([asThere.names, asThere.at]).toEqual([['As in Anki', 'Normal'], '-1']);
    expect(await asThere.choose(1)).toEqual([3, { asInAnki: false, profile: null }]);

    const theirs = await design({ settings: { asInAnki: false, profile: 4 } }, { profiles });
    expect([theirs.names, theirs.at]).toEqual([['As in Anki', 'Normal', 'Kanji'], '4']);
    expect(await theirs.choose(0)).toEqual([3, { asInAnki: null }]);
    expect(await theirs.choose(2)).toEqual([3, { asInAnki: false, profile: 4 }]);

    // Any other only chooses between the designs they made.
    const other = await design({ looks: false, settings: { profile: 4 } }, { profiles });
    expect(other.names).toEqual(['Normal', 'Kanji']);
    expect(await other.choose(0)).toEqual([3, { profile: null }]);
  });

  test('a deck that only has cards of Anki has nothing else to set', async () => {
    const id = deckWith(5);
    const { page, deck } = windows([studyDeck({ id, anki: 5, sources: [], cards: 0 })], [deckView()]);
    page.vm.settings(deck(id));
    await flushPromises();
    expect(at(page, 'study-deck-new').exists()).toBe(false);
    expect(page.find('study-decks-in-step-stub').exists()).toBe(true);
  });

  test('which words of a source come is saved all together', async () => {
    const { page, deck } = windows([IMMERSION]);
    page.vm.source(deck(3), BOCCHI);
    await flushPromises();
    expect(page.get('h2').text()).toBe('BOCCHI');
    expect(read(page, 'study-source-count')).toBe('1,498 words · 603 to learn');
    // There are none of a kind that it does not have.
    expect(at(page, 'study-source-kind-pronoun').exists()).toBe(false);
    await at(page, 'study-source-kind-noun').trigger('click');
    const what = at(page, 'study-source-what');
    (what.element as HTMLSelectElement).selectedIndex = 1;
    await what.trigger('change');
    await flushPromises();
    expect(study.setSourceOptions).not.toHaveBeenCalled();
    await at(page, 'study-source-save').trigger('click');
    expect(study.setSourceOptions).toHaveBeenCalledWith(
      21,
      expect.objectContaining({ what: 'cover', amount: 80, without: ['noun'] }),
    );
    // The one of the page is as it was.
    expect(BOCCHI.options.without).toEqual([]);
  });

  test('with no words left it cannot be saved', async () => {
    total = 0;
    const { page, deck } = windows([IMMERSION]);
    page.vm.source(deck(3), BOCCHI);
    await flushPromises();
    expect(at(page, 'study-source-save').attributes('disabled')).toBeDefined();
    expect(read(page, 'study-source-count')).toBe('No words like that');
  });

  test('a source is paused or goes away with a press, and comes back with another', async () => {
    const { actions } = windows([IMMERSION]);
    await actions.setActive(N5 as StudySource, false);
    expect(said.at(-1)).toEqual(['No new words from JLPT N5 for now', 'Undo']);
    await run?.();
    expect(study.setSourceActive).toHaveBeenLastCalledWith(22, true);
    await actions.removeSource(N5 as StudySource);
    expect(said.at(-1)).toEqual(['JLPT N5 removed', 'Undo']);
    await run?.();
    expect(study.restoreSource).toHaveBeenCalledWith(22);
  });

  describe('a deck that goes', () => {
    const others = [studyDeck({ id: 2, name: 'JLPT' }), studyDeck({ id: 1, name: 'Movies' })];

    test('says what stays, and takes the rest to another deck unless they stop', async () => {
      const { page, deck } = windows([{ ...IMMERSION, cards: 650, known: 612 }, ...others]);
      page.vm.remove(deck(3));
      await flushPromises();
      expect(read(page, 'study-deck-delete-window')).toContain('612 words you know stay known');
      expect(read(page, 'study-deck-delete-window')).toContain('The other 38');
      const into = at(page, 'study-deck-move-to');
      expect(into.findAll('option').map((one) => one.text())).toEqual(['JLPT', 'Movies']);
      (into.element as HTMLSelectElement).selectedIndex = 1;
      await into.trigger('change');
      await at(page, 'study-deck-delete-go').trigger('click');
      await flushPromises();
      expect(study.deleteDeck).toHaveBeenCalledWith(3, { moveTo: 1 });
      expect(page.find('[role="dialog"]').exists()).toBe(false);
      expect(said).toEqual([['Immersion deleted', 'Undo']]);
      await run?.();
      expect(study.restoreDeck).toHaveBeenCalledWith(3, null);

      page.vm.remove(deck(3));
      await flushPromises();
      await at(page, 'study-deck-stop').get('input').setValue();
      await at(page, 'study-deck-delete-go').trigger('click');
      expect(study.deleteDeck).toHaveBeenLastCalledWith(3, {});
    });

    test('takes its history with it only when they ask', async () => {
      const { page, deck } = windows([{ ...IMMERSION, cards: 5, known: 5 }]);
      page.vm.remove(deck(3));
      await flushPromises();
      expect(at(page, 'study-deck-forget').attributes('aria-checked')).toBe('false');
      await at(page, 'study-deck-forget').trigger('click');
      await at(page, 'study-deck-delete-go').trigger('click');
      await flushPromises();
      expect(study.deleteDeck).toHaveBeenCalledWith(3, { forget: true });

      // The next time it is asked again.
      page.vm.remove(deck(3));
      await flushPromises();
      expect(at(page, 'study-deck-forget').attributes('aria-checked')).toBe('false');
    });

    test('lets the reader forget words learned in the deck too when starting over', async () => {
      const { page, deck } = windows([{ ...IMMERSION, cards: 5, known: 5 }]);
      page.vm.remove(deck(3));
      await flushPromises();
      expect(at(page, 'study-deck-forget-known').attributes('aria-checked')).toBe('false');
      await at(page, 'study-deck-forget-known').trigger('click');
      await at(page, 'study-deck-delete-go').trigger('click');
      await flushPromises();
      expect(study.deleteDeck).toHaveBeenCalledWith(3, { forgetKnown: true });
    });

    test('with nothing in it, is gone without a question', async () => {
      const { page, deck } = windows([studyDeck({ id: 3, name: 'Empty', cards: 0, known: 0, sources: [] }), ...others]);
      page.vm.remove(deck(3));
      await flushPromises();
      expect(page.find('[role="dialog"]').exists()).toBe(false);
      expect(study.deleteDeck).toHaveBeenCalledWith(3, {});
      expect(said).toEqual([['Empty deleted', 'Undo']]);
    });

    test('with answers that their Anki has not got yet, says how many would be lost', async () => {
      const id = deckWith(5);
      vi.mocked(study.deleteDeck).mockResolvedValueOnce('waiting');
      const { page, deck } = windows(
        [studyDeck({ id, name: 'Mining', anki: 5, cards: 0, known: 0, sources: [] })],
        [deckView()],
        3,
      );
      page.vm.remove(deck(id));
      await flushPromises();
      expect(read(page, 'study-deck-delete-window')).toContain('Your deck in Anki stays as it is');
      expect(read(page, 'study-deck-lost')).toContain('3 answers');
      await at(page, 'study-deck-delete-go').trigger('click');
      await flushPromises();
      expect(study.deleteDeck).toHaveBeenCalledWith(id, { lose: true });
      // It is still there, with more to be lost than it said.
      expect([page.find('[role="dialog"]').exists(), said, loadAnki.mock.calls.length]).toEqual([true, [], 1]);

      vi.mocked(study.deleteDeck).mockResolvedValueOnce({ anki: 'Mining::日本語' });
      await at(page, 'study-deck-delete-go').trigger('click');
      await flushPromises();
      await run?.();
      expect(study.restoreDeck).toHaveBeenCalledWith(id, 'Mining::日本語');
      expect(loadAnki).toHaveBeenCalledTimes(3);
    });
  });
});
