// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { computed, defineComponent, h, nextTick, ref, type Ref } from 'vue';
import type { Poll } from '@brigadasos/nadeshiko-sdk';
import { DISMISSED_POLLS_KEY } from '~/utils/polls';

/** The home card walks through pending polls one at a time and waits for nudges in the same corner. */

const $fetch = vi.fn();
const capture = vi.fn();
const isLoggedIn = ref(false);
const state = new Map<string, Ref<unknown>>();
vi.stubGlobal('$fetch', $fetch);
vi.stubGlobal('usePostHog', () => ({ capture }));
vi.stubGlobal('computed', computed);
vi.stubGlobal('useState', <T>(key: string, init: () => T) => {
  if (!state.has(key)) state.set(key, ref(init()));
  return state.get(key);
});
vi.stubGlobal('userStore', () => ({
  get isLoggedIn() {
    return isLoggedIn.value;
  },
}));

vi.mock('vue-toastification', () => ({ POSITION: { BOTTOM_LEFT: 'bottom-left' }, useToast: () => vi.fn() }));

import { useOpenPolls } from '~/composables/useOpenPolls';
vi.stubGlobal('useOpenPolls', useOpenPolls);
import { openNudgePanels } from '~/composables/useNudgePanel';
import HomePoll from './HomePoll.vue';

function poll(id: string, over: Partial<Poll> = {}): Poll {
  return {
    id,
    question: `Q ${id}`,
    multiple: false,
    audience: 'ALL',
    closesAt: null,
    isOpen: true,
    voterCount: 0,
    options: [],
    myVote: null,
    canVote: false,
    restricted: false,
    createdAt: '2026-12-01T00:00:00Z',
    ...over,
  } as Poll;
}

/** Stands in for PollCard: shows which poll and position it got, and re-emits its events on demand. */
const CardStub = defineComponent({
  props: ['poll', 'position', 'hasNext'],
  emits: ['voted', 'dismiss', 'next'],
  setup(props, { emit }) {
    return () =>
      h('div', { 'data-testid': 'card' }, [
        h('span', { class: 'question' }, props.poll.question),
        h('span', { class: 'position' }, props.position ? `${props.position.index}/${props.position.total}` : ''),
        h('span', { class: 'has-next' }, String(Boolean(props.hasNext))),
        h('button', { class: 'dismiss', onClick: () => emit('dismiss') }),
        h('button', { class: 'next', onClick: () => emit('next') }),
        h('button', { class: 'vote', onClick: () => emit('voted', { ...props.poll, myVote: ['o'] }) }),
      ]);
  },
});

const mounted: { unmount: () => void }[] = [];

async function render() {
  const wrapper = mount(HomePoll, {
    global: { stubs: { PollCard: CardStub } },
  });
  mounted.push(wrapper);
  await flushPromises();
  await nextTick();
  return wrapper;
}

beforeEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  state.clear();
  localStorage.clear();
  isLoggedIn.value = false;
  openNudgePanels.value = 0;
  $fetch.mockReset();
  capture.mockReset();
  $fetch.mockResolvedValue({ items: [poll('a'), poll('b')] });
});

describe('the queue', () => {
  test('shows the first pending poll with a counter', async () => {
    const wrapper = await render();
    expect(wrapper.find('.question').text()).toBe('Q a');
    expect(wrapper.find('.position').text()).toBe('1/2');
    expect(wrapper.find('.has-next').text()).toBe('true');
  });

  test('closing one shows the next and remembers it; closing the last hides the card', async () => {
    const wrapper = await render();
    await wrapper.find('.dismiss').trigger('click');
    expect(wrapper.find('.question').text()).toBe('Q b');
    expect(wrapper.find('.has-next').text()).toBe('false');
    expect(JSON.parse(localStorage.getItem(DISMISSED_POLLS_KEY) ?? '[]')).toEqual(['a']);
    expect(capture).toHaveBeenCalledWith('poll_dismissed', { poll_id: 'a' });
    await wrapper.find('.dismiss').trigger('click');
    expect(wrapper.find('[data-testid="card"]').exists()).toBe(false);
  });

  test('a vote keeps the card on the results, and Next moves on without remembering a dismissal', async () => {
    const wrapper = await render();
    await wrapper.find('.vote').trigger('click');
    expect(wrapper.find('.question').text()).toBe('Q a');
    await wrapper.find('.next').trigger('click');
    expect(wrapper.find('.question').text()).toBe('Q b');
    expect(localStorage.getItem(DISMISSED_POLLS_KEY)).toBeNull();
  });

  test('a single pending poll has no counter', async () => {
    $fetch.mockResolvedValue({ items: [poll('only')] });
    const wrapper = await render();
    expect(wrapper.find('.position').text()).toBe('');
  });

  test('a failed load shows nothing', async () => {
    $fetch.mockRejectedValue(new Error('down'));
    const wrapper = await render();
    expect(wrapper.find('[data-testid="card"]').exists()).toBe(false);
  });
});

test('the card waits while a nudge holds the corner', async () => {
  openNudgePanels.value = 1;
  const wrapper = await render();
  expect(wrapper.find('[data-testid="card"]').exists()).toBe(false);
  openNudgePanels.value = 0;
  await nextTick();
  expect(wrapper.find('[data-testid="card"]').exists()).toBe(true);
});

test('signing in reloads the polls', async () => {
  const wrapper = await render();
  $fetch.mockResolvedValue({ items: [poll('fresh', { canVote: true })] });
  isLoggedIn.value = true;
  await flushPromises();
  await nextTick();
  expect(wrapper.find('.question').text()).toBe('Q fresh');
});

describe('useOpenPolls', () => {
  test('fetches once, replaces a voted poll and drops the pending dot', async () => {
    const { loadOpenPolls, replacePoll, hasPendingPoll } = useOpenPolls();
    await loadOpenPolls();
    await loadOpenPolls();
    expect($fetch).toHaveBeenCalledTimes(1);
    expect(hasPendingPoll.value).toBe(true);
    replacePoll(poll('a', { myVote: ['o'] }));
    replacePoll(poll('b', { myVote: ['o'] }));
    expect(hasPendingPoll.value).toBe(false);
  });

  test('replacing before anything loaded is a no-op', () => {
    const { replacePoll, polls } = useOpenPolls();
    replacePoll(poll('a'));
    expect(polls.value).toBeNull();
  });
});
