// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import type { Poll } from '@brigadasos/nadeshiko-sdk';

/** /polls: open polls (or an empty box), then closed ones with "more". */

const handleApiError = vi.fn();
vi.mock('~/utils/apiError', () => ({ handleApiError: (...a: unknown[]) => handleApiError(...a) }));

const $fetch = vi.fn();
const replacePoll = vi.fn();
const isLoggedIn = ref(false);
vi.stubGlobal('$fetch', $fetch);
vi.stubGlobal('useI18n', () => ({ t: (k: string) => k, locale: ref('en') }));
vi.stubGlobal('useSeoMeta', vi.fn());
vi.stubGlobal('useRequestURL', () => new URL('https://nadeshiko.co/polls'));
vi.stubGlobal('useOpenPolls', () => ({ replacePoll }));
vi.stubGlobal('userStore', () => ({
  get isLoggedIn() {
    return isLoggedIn.value;
  },
}));

import PollsPage from './polls.vue';

function poll(id: string, isOpen = true): Poll {
  return { id, question: `Q ${id}`, isOpen, options: [], myVote: null } as unknown as Poll;
}

const CardStub = {
  props: ['poll'],
  emits: ['voted'],
  template: `<div data-testid="card" @click="$emit('voted', { ...poll, myVote: ['o'] })">{{ poll.question }}</div>`,
};

function respond(open: Poll[], closedPages: Poll[][], closedTotal: number) {
  $fetch.mockImplementation(async (_url: string, options: { query: { status: string; page: number } }) => {
    if (options.query.status === 'OPEN') return { items: open, total: open.length };
    return { items: closedPages[options.query.page - 1] ?? [], total: closedTotal };
  });
}

async function render() {
  const wrapper = mount(PollsPage, { global: { stubs: { PollCard: CardStub, UiBaseIcon: true } } });
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  $fetch.mockReset();
  handleApiError.mockReset();
  replacePoll.mockReset();
});

test('lists open polls, then closed ones, and loads more closed ones', async () => {
  respond([poll('a')], [[poll('c1', false)], [poll('c2', false)]], 2);
  const wrapper = await render();
  expect(wrapper.text()).toContain('polls.open');
  expect(wrapper.text()).toContain('Q a');
  expect(wrapper.text()).toContain('Q c1');
  await wrapper
    .findAll('button')
    .find((b) => b.text() === 'polls.more')!
    .trigger('click');
  await flushPromises();
  expect(wrapper.text()).toContain('Q c2');
  expect(wrapper.findAll('button').some((b) => b.text() === 'polls.more')).toBe(false);
});

test('a vote updates the list and the shared state', async () => {
  respond([poll('a')], [[]], 0);
  const wrapper = await render();
  await wrapper.find('[data-testid="card"]').trigger('click');
  expect(replacePoll).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', myVote: ['o'] }));
});

describe('empty and failing', () => {
  test('no open polls shows the empty box instead of the heading', async () => {
    respond([], [[]], 0);
    const wrapper = await render();
    expect(wrapper.text()).toContain('polls.noneOpen');
    expect(wrapper.text()).not.toContain('polls.open');
    expect(wrapper.text()).not.toContain('polls.closedTitle');
  });

  test('a failed load shows the error', async () => {
    $fetch.mockRejectedValue(new Error('down'));
    const wrapper = await render();
    expect(wrapper.text()).toContain('errors.generic');
  });

  test('a failed "more" is reported', async () => {
    respond([], [[poll('c1', false)]], 5);
    const wrapper = await render();
    $fetch.mockRejectedValue(new Error('down'));
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'polls.more')!
      .trigger('click');
    await flushPromises();
    expect(handleApiError).toHaveBeenCalledWith('polls.more', expect.any(Error));
  });

  test('signing in reloads', async () => {
    respond([], [[]], 0);
    await render();
    const calls = $fetch.mock.calls.length;
    isLoggedIn.value = true;
    await flushPromises();
    expect($fetch.mock.calls.length).toBeGreaterThan(calls);
  });
});
