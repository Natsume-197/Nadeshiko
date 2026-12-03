// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import type { Poll } from '@brigadasos/nadeshiko-sdk';

/** Admin polls: create one, see the counts, close one early, delete one. */

const handleApiError = vi.fn();
vi.mock('~/utils/apiError', () => ({ handleApiError: (...a: unknown[]) => handleApiError(...a) }));

const $fetch = vi.fn();
vi.stubGlobal('$fetch', $fetch);
const confirm = vi.fn();
vi.stubGlobal('confirm', confirm);
vi.stubGlobal('useI18n', () => ({
  t: (k: string, params?: unknown) => (params === undefined ? k : `${k}:${JSON.stringify(params)}`),
  locale: ref('en'),
}));

import PollsManager from './PollsManager.vue';

function poll(id: string, over: Partial<Poll> = {}): Poll {
  return {
    id,
    question: `Q ${id}`,
    multiple: true,
    audience: 'PATRONS',
    closesAt: new Date(Date.now() + 86_400_000 * 3).toISOString(),
    isOpen: true,
    voterCount: 4,
    options: [
      { id: `${id}-1`, label: 'One', voteCount: 3 },
      { id: `${id}-2`, label: 'Two', voteCount: 1 },
    ],
    myVote: null,
    canVote: true,
    restricted: false,
    createdAt: '2026-12-01T00:00:00Z',
    ...over,
  } as Poll;
}

type Handler = (options?: { method?: string; body?: unknown }) => unknown;
function route(handlers: Record<string, Handler>) {
  $fetch.mockImplementation(async (url: string, options?: { method?: string; body?: unknown }) => {
    const key = `${options?.method ?? 'GET'} ${url}`;
    const handler = handlers[key];
    if (!handler) throw new Error(`unexpected ${key}`);
    return handler(options);
  });
}

async function render() {
  const wrapper = mount(PollsManager, {
    global: {
      stubs: {
        UiBaseIcon: true,
        AdminUiPageHeader: {
          props: ['title', 'count'],
          template: '<header>{{ title }} {{ count }}<slot name="actions" /></header>',
        },
        AdminUiCard: { props: ['title'], template: '<section>{{ title }}<slot /></section>' },
        AdminUiBadge: { template: '<span><slot /></span>' },
      },
    },
    attachTo: document.body,
  });
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  confirm.mockReset();
  $fetch.mockReset();
  handleApiError.mockReset();
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('the list', () => {
  test('shows each poll with its counts and badges', async () => {
    route({ 'GET /v1/admin/polls': () => ({ items: [poll('a'), poll('b', { isOpen: false })], total: 2 }) });
    const wrapper = await render();
    expect(wrapper.text()).toContain('Q a');
    expect(wrapper.text()).toContain('3 · 75%');
    expect(wrapper.text()).toContain('polls.patrons');
    expect(wrapper.text()).toContain('polls.closed');
    expect(wrapper.findAll('button').filter((b) => b.text() === 'polls.admin.closeNow')).toHaveLength(1);
  });

  test('an empty list says so, and a failed load is reported', async () => {
    route({ 'GET /v1/admin/polls': () => ({ items: [], total: 0 }) });
    expect((await render()).text()).toContain('polls.admin.empty');
    route({});
    await render();
    expect(handleApiError).toHaveBeenCalledWith('admin.polls.list', expect.any(Error));
  });
});

describe('creating', () => {
  test('needs a question and two options, then posts the trimmed draft and resets it', async () => {
    let body: unknown;
    route({
      'GET /v1/admin/polls': () => ({ items: [], total: 0 }),
      'POST /v1/admin/polls': (options) => {
        body = options?.body;
        return poll('new');
      },
    });
    const wrapper = await render();
    const submit = () => wrapper.find('button[type="submit"]');
    expect(submit().attributes('disabled')).toBeDefined();

    await wrapper.find('input[maxlength="200"]').setValue('  Which one?  ');
    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('polls.admin.addOption'))!
      .trigger('click');
    expect(wrapper.findAll('input[maxlength="120"]')).toHaveLength(3);
    await wrapper.find('button[aria-label="polls.admin.removeOption"]').trigger('click');
    expect(wrapper.findAll('input[maxlength="120"]')).toHaveLength(2);
    const options = wrapper.findAll('input[maxlength="120"]');
    await options[0]!.setValue(' A ');
    await options[1]!.setValue('B');
    await wrapper.find('input[type="checkbox"]').setValue(true);
    await wrapper.find('select').setValue('PATRONS');
    await wrapper.find('input[type="datetime-local"]').setValue('2026-12-10T12:00');

    expect(submit().attributes('disabled')).toBeUndefined();
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(body).toMatchObject({ question: 'Which one?', multiple: true, audience: 'PATRONS' });
    expect((body as { options: string[] }).options).toHaveLength(2);
    expect((body as { closesAt: string }).closesAt).toMatch(/^2026-12-10T/);
    expect(wrapper.text()).toContain('Q new');
    expect((wrapper.find('input[maxlength="200"]').element as HTMLInputElement).value).toBe('');
  });

  test('a failed create is reported and keeps the draft', async () => {
    route({ 'GET /v1/admin/polls': () => ({ items: [], total: 0 }) });
    const wrapper = await render();
    await wrapper.find('input[maxlength="200"]').setValue('Q');
    const options = wrapper.findAll('input[maxlength="120"]');
    await options[0]!.setValue('A');
    await options[1]!.setValue('B');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(handleApiError).toHaveBeenCalledWith('admin.polls.create', expect.any(Error));
    expect((wrapper.find('input[maxlength="200"]').element as HTMLInputElement).value).toBe('Q');
  });
});

describe('closing and deleting', () => {
  test('close now swaps in the closed poll', async () => {
    route({
      'GET /v1/admin/polls': () => ({ items: [poll('a')], total: 1 }),
      'PATCH /v1/admin/polls/a': () => poll('a', { isOpen: false }),
    });
    const wrapper = await render();
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'polls.admin.closeNow')!
      .trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('polls.closed');
  });

  test('delete asks first, then removes it', async () => {
    route({
      'GET /v1/admin/polls': () => ({ items: [poll('a')], total: 1 }),
      'DELETE /v1/admin/polls/a': () => undefined,
    });
    const wrapper = await render();
    confirm.mockReturnValueOnce(false).mockReturnValueOnce(true);
    const del = () => wrapper.find('button[aria-label="polls.admin.delete"]');
    await del().trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Q a');
    await del().trigger('click');
    await flushPromises();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).not.toContain('Q a');
  });

  test('failures are reported', async () => {
    route({ 'GET /v1/admin/polls': () => ({ items: [poll('a')], total: 1 }) });
    const wrapper = await render();
    confirm.mockReturnValue(true);
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'polls.admin.closeNow')!
      .trigger('click');
    await wrapper.find('button[aria-label="polls.admin.delete"]').trigger('click');
    await flushPromises();
    expect(handleApiError).toHaveBeenCalledWith('admin.polls.close', expect.any(Error));
    expect(handleApiError).toHaveBeenCalledWith('admin.polls.delete', expect.any(Error));
  });
});
