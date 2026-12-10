// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import type { Poll } from '@brigadasos/nadeshiko-sdk';

/** One poll: buttons until the reader votes, then bars; sign-in first for a signed-out reader. */

const handleApiError = vi.fn();
vi.mock('~/utils/apiError', () => ({ handleApiError: (...a: unknown[]) => handleApiError(...a) }));

const $fetch = vi.fn();
const openLoginModal = vi.fn();
const capture = vi.fn();
const isLoggedIn = ref(true);
vi.stubGlobal('$fetch', $fetch);
vi.stubGlobal('usePostHog', () => ({ capture }));
vi.stubGlobal('useI18n', () => ({
  t: (k: string, params?: unknown) => (params === undefined ? k : `${k}:${JSON.stringify(params)}`),
  locale: ref('en'),
}));
vi.stubGlobal('useLocalePath', () => (p: string) => `/en${p}`);
vi.stubGlobal('useLoginModal', () => ({ openLoginModal }));
vi.stubGlobal('userStore', () => ({
  get isLoggedIn() {
    return isLoggedIn.value;
  },
}));

import PollCard from './PollCard.vue';

function makePoll(over: Partial<Poll> = {}): Poll {
  return {
    id: 'p1',
    question: 'What next?',
    multiple: false,
    audience: 'ALL',
    closesAt: null,
    isOpen: true,
    voterCount: 4,
    options: [
      { id: 'o1', label: 'Vocabulary', voteCount: null },
      { id: 'o2', label: 'Names', voteCount: null },
    ],
    myVote: null,
    canVote: true,
    restricted: false,
    createdAt: '2026-12-01T00:00:00Z',
    ...over,
  } as Poll;
}

function render(props: Record<string, unknown>) {
  return mount(PollCard, {
    props: { poll: makePoll(), ...props },
    global: {
      stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' }, UiBaseIcon: true },
    },
  });
}

const optionButtons = (wrapper: ReturnType<typeof render>) =>
  wrapper.findAll('li button').filter((b) => b.text() === 'Vocabulary' || b.text() === 'Names');

beforeEach(() => {
  isLoggedIn.value = true;
  $fetch.mockReset();
  handleApiError.mockReset();
  openLoginModal.mockReset();
});
afterEach(() => vi.clearAllMocks());

describe('before voting', () => {
  test('options are buttons and the vote count is hidden', () => {
    const wrapper = render({});
    expect(optionButtons(wrapper)).toHaveLength(2);
    expect(wrapper.text()).not.toContain('polls.votes');
  });

  test('a single-answer poll votes on the first click and hands the result up', async () => {
    const voted = makePoll({
      myVote: ['o1'],
      options: [
        { id: 'o1', label: 'Vocabulary', voteCount: 3 },
        { id: 'o2', label: 'Names', voteCount: 1 },
      ],
    });
    $fetch.mockResolvedValue(voted);
    const wrapper = render({});
    await optionButtons(wrapper)[0]!.trigger('click');
    await flushPromises();
    expect($fetch).toHaveBeenCalledWith('/v1/polls/p1/vote', { method: 'POST', body: { optionIds: ['o1'] } });
    expect(capture).toHaveBeenCalledWith('poll_voted', {
      poll_id: 'p1',
      multiple: false,
      option_count: 1,
      surface: 'polls',
    });
    expect(wrapper.emitted('voted')?.[0]).toEqual([voted]);
  });

  test('a multiple-answer poll collects ticks, then votes with the button', async () => {
    $fetch.mockResolvedValue(makePoll({ multiple: true, myVote: ['o1', 'o2'] }));
    const wrapper = render({ poll: makePoll({ multiple: true }) });
    const vote = () => wrapper.findAll('button').find((b) => b.text() === 'polls.vote')!;
    expect(vote().attributes('disabled')).toBeDefined();
    await optionButtons(wrapper)[0]!.trigger('click');
    await optionButtons(wrapper)[1]!.trigger('click');
    await optionButtons(wrapper)[1]!.trigger('click');
    await optionButtons(wrapper)[1]!.trigger('click');
    expect(optionButtons(wrapper)[0]!.attributes('aria-pressed')).toBe('true');
    await vote().trigger('click');
    await flushPromises();
    expect($fetch).toHaveBeenCalledWith('/v1/polls/p1/vote', { method: 'POST', body: { optionIds: ['o1', 'o2'] } });
  });

  test('a signed-out reader is asked to sign in instead', async () => {
    isLoggedIn.value = false;
    const wrapper = render({});
    await optionButtons(wrapper)[0]!.trigger('click');
    expect(openLoginModal).toHaveBeenCalledWith('poll_vote');
    expect($fetch).not.toHaveBeenCalled();
  });

  test('a failed vote is reported', async () => {
    $fetch.mockRejectedValue(new Error('409'));
    const wrapper = render({});
    await optionButtons(wrapper)[0]!.trigger('click');
    await flushPromises();
    expect(handleApiError).toHaveBeenCalledWith('polls.vote', expect.any(Error));
    expect(wrapper.emitted('voted')).toBeUndefined();
  });
});

describe('after voting', () => {
  const voted = makePoll({
    myVote: ['o1'],
    options: [
      { id: 'o1', label: 'Vocabulary', voteCount: 3 },
      { id: 'o2', label: 'Names', voteCount: 1 },
    ],
  });

  test('shows percentages and the vote count', () => {
    const wrapper = render({ poll: voted });
    expect(optionButtons(wrapper)).toHaveLength(0);
    expect(wrapper.text()).toContain('75%');
    expect(wrapper.text()).toContain('25%');
    expect(wrapper.text()).toContain('polls.votes');
  });

  test('offers the next poll only when there is one', async () => {
    expect(render({ poll: voted }).text()).not.toContain('polls.next');
    const wrapper = render({ poll: voted, hasNext: true });
    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('polls.next'))!
      .trigger('click');
    expect(wrapper.emitted('next')).toHaveLength(1);
  });
});

describe('the header', () => {
  test('shows the position, the link and the close button', async () => {
    const wrapper = render({
      poll: makePoll(),
      position: { index: 2, total: 3 },
      dismissible: true,
      showLink: true,
    });
    expect(wrapper.text()).toContain('2/3');
    expect(wrapper.text()).not.toContain('polls.patrons');
    expect(wrapper.find('a').attributes('href')).toBe('/en/polls');
    await wrapper.find('button[aria-label="polls.dismiss"]').trigger('click');
    expect(wrapper.emitted('dismiss')).toHaveLength(1);
  });

  test('a closed poll says so', () => {
    expect(render({ poll: makePoll({ isOpen: false }) }).text()).toContain('polls.closed');
  });
});
