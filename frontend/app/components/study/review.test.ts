// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { previewReviews } from '@brigadasos/nadeshiko-shared/study';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { importedByNuxt, studyComponents, studyStubs } from '../../../test/study-components';
import { NOON, reviewSchedule, RULES, studyCard } from '../../../test/study-fixtures';
import { studyI18n } from '../../../test/study-i18n';
import { dragOf } from '~/utils/cardDrag';
import { OPEN_LOOK } from '~/utils/study';
import * as cardSwipe from '~/composables/useCardSwipe';
import * as phone from '~/composables/usePhone';
import EditCard from './EditCard.vue';
import GradeBar from './GradeBar.vue';
import ListeningFront from './ListeningFront.vue';
import RestScreen from './RestScreen.vue';
import ReviewCard from './ReviewCard.vue';
import Shortcuts from './Shortcuts.vue';
import Verdict from './Verdict.vue';

vi.mock('~/composables/useMotionPreference', () => ({
  useMotionPreference: () => ({ scrollBehavior: () => 'smooth' }),
}));
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useLocalePath', () => (path: string) => path);
importedByNuxt(cardSwipe, phone);

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const CommonBaseModal = { props: ['open'], template: '<div v-if="open" role="dialog"><slot /></div>' };
const global = {
  stubs: { UiBaseIcon: true, NuxtLink, CommonBaseModal },
};
/** Languages put different kinds of space between a number and its unit. */
const plain = (text: string) => text.replace(/\s+/g, ' ');

describe('ReviewCard', () => {
  const render = (revealed: boolean, more: Partial<InstanceType<typeof ReviewCard>['$props']> = {}) =>
    mount(ReviewCard, {
      props: {
        card: studyCard(),
        revealed,
        look: OPEN_LOOK,
        playing: false,
        label: 'Card 1 of 9',
        drag: dragOf({ buttons: 2 }),
        ...more,
      },
      attachTo: document.body,
      global: {
        components: { StudyVerdict: Verdict },
        stubs: {
          StudyListeningFront: true,
          StudyNadeshikoCard: {
            props: ['revealed'],
            emits: ['play', 'wordPlay', 'search'],
            template: `<div>{{ revealed ? 'back' : 'front' }}<button class="word" @click="$emit('wordPlay')" /></div>`,
          },
        },
      },
    });
  const face = (card: ReturnType<typeof render>) => card.find<HTMLElement>('[data-testid="study-card"]');
  const pointer = (type: string, x: number) =>
    new PointerEvent(type, {
      pointerId: 1,
      isPrimary: true,
      pointerType: 'touch',
      clientX: x,
      clientY: 100,
      bubbles: true,
    });

  test('a tap shows the answer, and only then', async () => {
    const card = render(false);
    await face(card).trigger('click');
    expect(card.emitted('reveal')).toHaveLength(1);
    await card.setProps({ revealed: true });
    await face(card).trigger('click');
    expect(card.emitted('reveal')).toHaveLength(1);
    card.unmount();
  });

  test('dragging it says what it will answer, and letting go answers', async () => {
    const card = render(true);
    face(card).element.dispatchEvent(pointer('pointerdown', 100));
    face(card).element.dispatchEvent(pointer('pointermove', 220));
    await card.vm.$nextTick();
    expect(card.find('.verdict').text()).toBe('Knew it');
    expect(face(card).attributes('style')).toContain('translateX(120px)');
    face(card).element.dispatchEvent(pointer('pointerup', 220));
    expect(card.emitted('answer')).toEqual([[3]]);
    card.unmount();
  });

  test('each side answers what the reader chose, and one without an answer only comes back', async () => {
    const card = render(true, { drag: dragOf({ buttons: 4, swipeLeft: 'none', swipeRight: 'easy' }) });
    const drag = async (to: number) => {
      face(card).element.dispatchEvent(pointer('pointerdown', 300));
      face(card).element.dispatchEvent(pointer('pointermove', to));
      await card.vm.$nextTick();
      const said = card.find('.verdict').exists() ? card.find('.verdict').text() : null;
      face(card).element.dispatchEvent(pointer('pointerup', to));
      return said;
    };
    expect([await drag(100), await drag(500)]).toEqual([null, 'Easy']);
    expect(card.emitted('answer')).toEqual([[4]]);
    card.unmount();
  });

  test('dragging it does nothing for whoever turned that off, and a tap goes on showing the answer', async () => {
    const card = render(true, { drag: dragOf({ buttons: 2, swipe: false }) });
    for (const [type, x] of [
      ['pointerdown', 100],
      ['pointermove', 220],
      ['pointerup', 220],
    ] as const)
      face(card).element.dispatchEvent(pointer(type, x));
    await card.vm.$nextTick();
    expect([card.find('.verdict').exists(), face(card).attributes('style')]).toEqual([false, undefined]);
    expect(card.emitted('answer')).toBeUndefined();
    await card.setProps({ revealed: false });
    await face(card).trigger('click');
    expect(card.emitted('reveal')).toHaveLength(1);
    card.unmount();
  });

  test('the focus follows the card, so a screen reader reads each new side', async () => {
    const card = render(false);
    expect(document.activeElement).toBe(face(card).element);
    (document.activeElement as HTMLElement).blur();
    await card.setProps({ revealed: true });
    await card.vm.$nextTick();
    expect(document.activeElement).toBe(face(card).element);
    expect(face(card).attributes('aria-label')).toBe('Card 1 of 9');
    card.unmount();
  });
});

test('ReviewCard says when the word’s recording starts, so the scene can stop', async () => {
  const card = mount(ReviewCard, {
    props: { card: studyCard(), revealed: true, look: OPEN_LOOK, playing: true, label: '' },
    global: {
      stubs: {
        StudyVerdict: true,
        StudyListeningFront: true,
        StudyNadeshikoCard: { emits: ['wordPlay'], template: `<button @click="$emit('wordPlay')" />` },
      },
    },
  });
  await card.find('button').trigger('click');
  expect(card.emitted('wordPlay')).toHaveLength(1);
});

describe('ReviewCard by ear', () => {
  const render = (props: Partial<InstanceType<typeof ReviewCard>['$props']> = {}) =>
    mount(ReviewCard, {
      props: {
        card: studyCard('1:たべる:listening', { byEar: true }),
        revealed: false,
        look: OPEN_LOOK,
        playing: false,
        label: 'Card 1 of 9',
        ...props,
      },
      global: {
        components: { StudyListeningFront: ListeningFront },
        stubs: { UiBaseIcon: true, StudyVerdict: true, StudyNadeshikoCard: { template: '<i class="back" />' } },
      },
    });
  const at = (card: ReturnType<typeof render>, id: string) => card.find(`[data-testid="${id}"]`);

  test('nothing says what is heard before the answer', async () => {
    const card = render();
    expect(card.text()).toBe('By earDo you understand it?Slower');
    const { word, scene } = studyCard();
    const told = [
      word.headword,
      'たべ',
      scene?.segment.publicId,
      scene?.segment.urls.imageUrl,
      scene?.segment.textJa.content,
    ];
    for (const secret of told) expect(card.html()).not.toContain(secret);

    await at(card, 'study-listening-play').trigger('click');
    await at(card, 'study-listening-slower').trigger('click');
    expect(card.emitted('play')).toEqual([[1], [0.75]]);
    expect(card.emitted('reveal')).toBeUndefined();

    await card.setProps({ revealed: true });
    expect([at(card, 'study-listening').exists(), card.find('.back').exists()]).toEqual([false, true]);
  });

  test('says why there is nothing to hear', async () => {
    const card = render({ failed: true });
    expect(card.text()).toBe('By earThe sound could not be loaded. Try again.Slower');
    expect(at(card, 'study-listening-play').attributes('disabled')).toBeUndefined();

    await card.setProps({ card: studyCard('1:たべる:listening', { byEar: true, scene: null }), failed: false });
    expect(card.text()).toBe('By earNo scene has this word yetSlower');
    expect(at(card, 'study-listening-play').attributes('disabled')).toBe('');
  });
});

describe('GradeBar', () => {
  afterEach(() => vi.useRealTimers());
  const previews = previewReviews(reviewSchedule(), NOON, { rules: RULES, seed: 'x' });
  const render = (props: { revealed: boolean; buttons: 2 | 4 }) =>
    mount(GradeBar, {
      props: {
        left: { fresh: 22, learning: 3, reviews: 148 },
        kind: 'learning',
        previews: props.revealed ? previews : null,
        now: NOON,
        ...props,
      },
      global,
    });

  test('first it offers the answer, under what is left', async () => {
    const bar = render({ revealed: false, buttons: 2 });
    expect(bar.find('button').text()).toBe('Show answer');
    const left = bar.find('[data-testid="study-left"]');
    expect(plain(left.text())).toBe('22 + 3 + 148');
    expect(left.attributes('aria-label')).toBe('New: 22. Learning: 3. To review: 148.');
    expect(bar.find('.is-now').text()).toBe('3');
    await bar.find('button').trigger('click');
    expect(bar.emitted('reveal')).toHaveLength(1);
  });

  test('then two buttons, each with when the word comes back', async () => {
    const bar = render({ revealed: true, buttons: 2 });
    expect(bar.findAll('button').map((button) => plain(button.text()))).toEqual([
      "Didn't know10 min",
      'Knew it18 days',
    ]);
    await bar.find('[data-testid="study-answer-3"]').trigger('click');
    await bar.find('[data-testid="study-answer-1"]').trigger('click');
    expect(bar.emitted('answer')).toEqual([[3], [1]]);
  });

  test('a double tap presses only the button that was there', async () => {
    vi.useFakeTimers();
    const bar = render({ revealed: false, buttons: 2 });
    const tap = (id: string) => bar.find(`[data-testid="study-${id}"]`).trigger('click');
    await tap('reveal');
    await bar.setProps({ revealed: true, previews });
    vi.advanceTimersByTime(120);
    await tap('answer-3');
    expect(bar.emitted('answer')).toBeUndefined();
    vi.advanceTimersByTime(300);
    await tap('answer-3');
    expect(bar.emitted('answer')).toEqual([[3]]);
    // The next card has "Show answer" where the finger still is.
    await bar.setProps({ revealed: false, previews: null });
    vi.advanceTimersByTime(120);
    await tap('reveal');
    expect(bar.emitted('reveal')).toHaveLength(1);
    vi.advanceTimersByTime(300);
    await tap('reveal');
    expect(bar.emitted('reveal')).toHaveLength(2);
  });

  test('while the card is being put away there is nothing to answer', async () => {
    const bar = render({ revealed: true, buttons: 4 });
    await bar.setProps({ busy: true });
    for (const button of bar.findAll('button')) await button.trigger('click');
    expect(bar.emitted('answer')).toBeUndefined();
  });

  test('or Anki’s four, for whoever wants them', () => {
    const bar = render({ revealed: true, buttons: 4 });
    expect(bar.findAll('button span:first-child').map((label) => label.text())).toEqual([
      'Again',
      'Hard',
      'Good',
      'Easy',
    ]);
  });

  test('or without when the word comes back', async () => {
    const bar = render({ revealed: true, buttons: 2 });
    await bar.setProps({ previews: null });
    expect(bar.findAll('button').map((button) => button.text())).toEqual(["Didn't know", 'Knew it']);
  });

  test('once the time to answer is over it can only go on, with the word failed', async () => {
    const bar = render({ revealed: true, buttons: 4 });
    await bar.setProps({ late: true });
    expect(bar.findAll('button').map((button) => plain(button.text()))).toEqual(['Go onTime is up · 10 min']);
    await bar.find('button').trigger('click');
    expect(bar.emitted('answer')).toEqual([[1]]);
    await bar.setProps({ previews: null });
    expect(bar.find('.grade-bar__wait').text()).toBe('Time is up');
  });
});

test('the keys are the ones of the card that is on the table', () => {
  const Row = { props: ['description'], template: '<p>{{ description }}</p>' };
  const keysOf = (props: { anki?: 'there' | 'here'; noWord?: boolean } = {}) =>
    mount(Shortcuts, {
      props: { open: true, fourButtons: false, ...props },
      global: { stubs: { ...global.stubs, SearchModalShortcutRow: Row } },
    })
      .findAll('p')
      .map((row) => row.text());
  const [ours, here, noWord] = [keysOf(), keysOf({ anki: 'here' }), keysOf({ anki: 'here', noWord: true })];
  const without = (some: string[], others: string[]) => some.filter((key) => !others.includes(key));
  const [known, later, replay] = [
    studyI18n.t('study.review.known'),
    studyI18n.t('study.later.action'),
    studyI18n.t('ankiDeck.review.replay'),
  ];
  // One that came in a file has no scene nor word of ours, and is still one of here.
  expect(without(ours, here)).toEqual(
    [
      'study.keys.replay',
      'study.keys.word',
      'study.review.anotherScene',
      'study.review.context',
      'study.review.edit',
    ].map((key) => studyI18n.t(key)),
  );
  expect(here).toEqual(expect.arrayContaining([known, later, replay]));
  expect(without(here, noWord)).toEqual([known]);
  // One that is changed only in Anki is just answered.
  expect(without(here, keysOf({ anki: 'there' }))).toEqual([later, known]);
});

describe('RestScreen', () => {
  const render = (reason: 'stretch' | 'away') =>
    mount(RestScreen, { props: { reason, done: 50, left: 120 }, global, attachTo: document.body });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('useFormat', () => ({ formatNumber: String }));
  });
  afterEach(() => vi.useRealTimers());

  test('says how far it is, and the key that shows an answer goes on', async () => {
    const rest = render('stretch');
    expect(rest.find('h1').text()).toBe('Time for a break');
    expect(rest.text()).toContain('50 done, 120 to go');
    const button = rest.find('[data-testid="study-rest-go-on"]');
    expect(document.activeElement).toBe(button.element);
    // The second half of a double press on the last card.
    await button.trigger('click');
    expect(rest.emitted('goOn')).toBeUndefined();
    vi.advanceTimersByTime(400);
    await button.trigger('click');
    expect(rest.emitted('goOn')).toHaveLength(1);
    rest.unmount();
  });

  test('asks whoever left it alone whether they are there, and why it stopped', () => {
    const rest = render('away');
    expect(rest.find('h1').text()).toBe('Are you still there?');
    expect(rest.text()).toContain("so that the rest don't count as failed");
    rest.unmount();
  });
});

describe('EditCard', () => {
  const mounted = { components: studyComponents, stubs: studyStubs };

  test('starts with what the card has and saves only text that says something', async () => {
    const card = studyCard(undefined, { meaning: 'comer', pinned: true });
    const dialog = mount(EditCard, { props: { open: false, card, saving: false }, global: mounted });
    await dialog.setProps({ open: true });
    const meaning = dialog.find<HTMLTextAreaElement>('[data-testid="study-edit-meaning"]');
    expect(meaning.element.value).toBe('comer');
    await meaning.setValue('   ');
    await dialog.find('[data-testid="study-edit-note"]').setValue('  irregular no  ');
    const pin = dialog.find('[data-testid="study-edit-pin"]');
    expect(pin.attributes('aria-checked')).toBe('true');
    await pin.trigger('click');
    await dialog.find('form').trigger('submit');
    expect(dialog.emitted('save')).toEqual([[{ meaning: null, note: 'irregular no', pinned: false }]]);
  });

  test('changes left without saving are gone the next time', async () => {
    const dialog = mount(EditCard, { props: { open: true, card: studyCard(), saving: false }, global: mounted });
    await dialog.find('[data-testid="study-edit-note"]').setValue('half a thought');
    await dialog.setProps({ open: false });
    await dialog.setProps({ open: true });
    expect(dialog.find<HTMLTextAreaElement>('[data-testid="study-edit-note"]').element.value).toBe('');
  });

  test('a card without a scene has none to keep', () => {
    const dialog = mount(EditCard, {
      props: { open: true, card: studyCard(undefined, { scene: null }), saving: false },
      global: mounted,
    });
    expect(dialog.find('[data-testid="study-edit-pin"]').exists()).toBe(false);
    expect(dialog.find('[data-testid="study-edit-note"]').exists()).toBe(true);
  });
});
