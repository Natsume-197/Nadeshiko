// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { defineComponent, reactive, ref, watch } from 'vue';

/** The requests page: a public list rendered on the server, votes and boosts for signed-in readers, and the form. */

vi.mock('~/utils/apiError', () => ({
  handleApiError: vi.fn(),
  apiErrorStatus: (err: { status?: number }) => err?.status,
}));

const $fetch = vi.fn();
const openLoginModal = vi.fn();
const toastSuccess = vi.fn();
const userState = { isLoggedIn: false, isAdmin: false };
const routeState = reactive({ query: {} as Record<string, string> });
vi.stubGlobal('$fetch', $fetch);
vi.stubGlobal('useI18n', () => ({
  t: (k: string, p?: Record<string, unknown>) => (p ? `${k} ${JSON.stringify(p)}` : k),
  locale: ref('en'),
}));
vi.stubGlobal('useRoute', () => routeState);
vi.stubGlobal('useLocalePath', () => (p: string) => `/en${p}`);
vi.stubGlobal('useRequestURL', () => new URL('https://nadeshiko.test/requests'));
vi.stubGlobal('useSeoMeta', vi.fn());
vi.stubGlobal('userStore', () => userState);
vi.stubGlobal('useLoginModal', () => ({ openLoginModal }));
vi.stubGlobal('useToastSuccess', toastSuccess);
vi.stubGlobal(
  'useAsyncData',
  async (
    _k: unknown,
    handler: (app: unknown, context: { signal?: AbortSignal }) => Promise<unknown>,
    options?: { watch?: unknown[] },
  ) => {
    const data = ref<unknown>(null);
    const refresh = async () => {
      data.value = await handler(null, {});
    };
    await refresh();
    if (options?.watch) watch(options.watch as never, refresh, { deep: true });
    return { data, refresh, pending: ref(false), error: ref(null) };
  },
);

import RequestsPage from './requests.vue';

const frieren = {
  id: '11111111-1111-4111-8111-111111111111',
  category: 'ANIME',
  kind: 'NEW',
  status: 'OPEN',
  title: 'Frieren',
  note: 'Season 2',
  sourceUrl: 'https://anilist.co/anime/154587',
  coverUrl: null,
  declineReason: null,
  voteCount: 3,
  boostCount: 1,
  score: 8,
  media: null,
  createdAt: '2026-11-20T00:00:00Z',
  releasedAt: null,
};

const allowance = {
  isPatron: true,
  openCount: 1,
  openLimit: 30,
  ownCount: 0,
  votedCount: 0,
  boosts: {
    perMonth: 5,
    used: 1,
    remaining: 4,
    resetsAt: '2026-12-01T00:00:00Z',
  },
  votedIds: [] as string[],
  boostedIds: [] as string[],
  boostedThisMonthIds: [] as string[],
  ownIds: [] as string[],
};

const mounted: { unmount: () => void }[] = [];

async function render() {
  const Host = defineComponent({
    components: { Page: RequestsPage },
    template: '<Suspense><Page /></Suspense>',
  });
  const wrapper = mount(Host, {
    attachTo: document.body,
    global: {
      stubs: {
        UiBaseIcon: true,
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
      },
    },
  });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}

function route(handlers: Record<string, (options?: { method?: string; body?: unknown; query?: unknown }) => unknown>) {
  $fetch.mockImplementation(async (url: string, options?: { method?: string }) => {
    const key = `${options?.method ?? 'GET'} ${url}`;
    const handler = handlers[key] ?? handlers[url];
    if (!handler) throw new Error(`unexpected ${key}`);
    return handler(options);
  });
}

beforeEach(() => {
  $fetch.mockReset();
  openLoginModal.mockReset();
  toastSuccess.mockReset();
  userState.isLoggedIn = false;
  userState.isAdmin = false;
  routeState.query = {};
});

afterEach(() => {
  while (mounted.length) mounted.pop()?.unmount();
});

describe('/requests', () => {
  test('lists open requests by score for anonymous readers, and asks them to sign in to vote', async () => {
    route({ '/v1/requests': () => ({ items: [frieren], total: 1 }) });
    const wrapper = await render();

    expect($fetch).toHaveBeenCalledWith('/v1/requests', {
      query: { status: 'ACTIVE', sort: 'TOP', page: 1, take: 24 },
    });
    expect(wrapper.get(`[data-testid="request-${frieren.id}"]`).text()).toContain('Frieren');
    expect(wrapper.find('[data-testid="requests-allowance"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="requests-boost-nudge"] a').attributes('href')).toBe('/en/plus');

    // Clicking the locked boost icon opens the Patreon unlock modal instead of doing nothing.
    const boostBtn = wrapper.get(`[data-testid="request-boost-${frieren.id}"]`);
    expect(boostBtn.attributes('disabled')).toBeUndefined();
    await boostBtn.trigger('click');
    expect(wrapper.find('[data-testid="requests-boost-unlock-modal"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="requests-boost-unlock-cta"]').attributes('href')).toBe('/en/plus');

    await wrapper.get(`[data-testid="request-vote-${frieren.id}"]`).trigger('click');
    expect(openLoginModal).toHaveBeenCalledWith('content_request');
  });

  test('filters by category and status', async () => {
    route({ '/v1/requests': () => ({ items: [], total: 0 }) });
    const wrapper = await render();

    await wrapper.get('[data-testid="requests-category-JDRAMA"]').trigger('click');
    await flushPromises();
    expect($fetch).toHaveBeenLastCalledWith('/v1/requests', {
      query: {
        status: 'ACTIVE',
        sort: 'TOP',
        page: 1,
        take: 24,
        category: 'JDRAMA',
      },
    });

    await wrapper.get('[data-testid="requests-tab-IN_PROGRESS"]').trigger('click');
    await flushPromises();
    expect($fetch).toHaveBeenLastCalledWith('/v1/requests', {
      query: {
        status: 'IN_PROGRESS',
        sort: 'TOP',
        page: 1,
        take: 24,
        category: 'JDRAMA',
      },
    });
    expect(wrapper.get('[data-testid="requests-empty"]').text()).toBe('requests.empty.IN_PROGRESS');

    await wrapper.get('[data-testid="requests-tab-RELEASED"]').trigger('click');
    await flushPromises();
    expect($fetch).toHaveBeenLastCalledWith('/v1/requests', {
      query: {
        status: 'RELEASED',
        sort: 'TOP',
        page: 1,
        take: 24,
        category: 'JDRAMA',
      },
    });
    expect(wrapper.get('[data-testid="requests-empty"]').text()).toBe('requests.empty.RELEASED');
  });

  test('a signed-in patron votes and boosts', async () => {
    userState.isLoggedIn = true;
    const state = { ...allowance, boostedIds: [frieren.id] };
    route({
      '/v1/requests': () => ({ items: [frieren], total: 1 }),
      '/v1/requests/me': () => ({ ...state }),
      [`POST /v1/requests/${frieren.id}/vote`]: () => {
        state.votedIds = [frieren.id];
        return { ...frieren, voteCount: 4, score: 9 };
      },
      [`POST /v1/requests/${frieren.id}/boost`]: () => {
        state.boostedThisMonthIds = [frieren.id];
        state.boosts = { ...state.boosts, remaining: 3, used: 2 };
        return { ...frieren, voteCount: 4, boostCount: 2, score: 14 };
      },
    });
    const wrapper = await render();
    expect(wrapper.get('[data-testid="requests-allowance"]').text()).toContain('"remaining":4');
    const meter = wrapper.get('meter');
    expect(meter.attributes('max')).toBe('5');
    expect(meter.attributes('value')).toBe('4');
    expect(wrapper.findAll('[data-testid="requests-allowance"] div[aria-hidden="true"] span')).toHaveLength(5);
    expect(wrapper.find('[data-testid="requests-boost-nudge"]').exists()).toBe(false);

    await wrapper.get(`[data-testid="request-vote-${frieren.id}"]`).trigger('click');
    await flushPromises();
    const vote = wrapper.get(`[data-testid="request-vote-${frieren.id}"]`);
    expect(vote.attributes('aria-pressed')).toBe('true');
    expect(vote.text()).toContain('9');

    const boost = wrapper.get(`[data-testid="request-boost-${frieren.id}"]`);
    expect(boost.attributes('disabled')).toBeUndefined();
    expect(boost.attributes('title')).toBe('requests.boost.hint');
    await boost.trigger('click');
    await wrapper.get('[data-testid="requests-boost-confirm"]').trigger('click');
    await flushPromises();
    expect(meter.attributes('value')).toBe('3');
    expect(boost.text()).toContain('+5');
    expect(boost.attributes('title')).toContain('requests.boost.already');
    expect(wrapper.get(`[data-testid="request-vote-${frieren.id}"]`).text()).toContain('14');
    expect(wrapper.get(`[data-testid="request-boost-${frieren.id}"]`).attributes('disabled')).toBeDefined();
    expect(toastSuccess).toHaveBeenCalled();
  });

  test('the form turns a bare ASIN into an Audible link and reports a vote on an existing request', async () => {
    userState.isLoggedIn = true;
    const posted: unknown[] = [];
    route({
      '/v1/requests': () => ({ items: [], total: 0 }),
      '/v1/requests/me': () => allowance,
      'POST /v1/requests': (options) => {
        posted.push(options?.body);
        return {
          request: { ...frieren, title: 'Oregairu 1' },
          outcome: 'voted',
        };
      },
    });
    const wrapper = await render();
    await wrapper.get('[data-testid="requests-new"]').trigger('click');
    await wrapper.get('#request-url').setValue('b07ppmbzhx');
    await wrapper.get('[data-testid="requests-form"]').trigger('submit');
    await flushPromises();

    expect(posted).toEqual([{ sourceUrl: 'https://www.audible.co.jp/pd/B07PPMBZHX' }]);
    expect(toastSuccess).toHaveBeenCalledWith('requests.outcome.voted {"title":"Oregairu 1"}');
    expect(wrapper.find('[data-testid="requests-form"]').exists()).toBe(false);
  });

  test('the form says when a title is already on Nadeshiko: what is missing, or that it is complete', async () => {
    userState.isLoggedIn = true;
    const posted: unknown[] = [];
    const onePiece = {
      category: 'ANIME',
      title: 'ONE PIECE',
      coverUrl: null,
      existing: {
        media: { id: 'op', slug: 'one-piece', name: 'ONE PIECE' },
        episodes: 100,
        totalEpisodes: null as number | null,
        complete: false,
      },
      activeRequestId: null,
    };
    let previewed = onePiece;
    route({
      '/v1/requests': () => ({ items: [], total: 0 }),
      '/v1/requests/me': () => allowance,
      'POST /v1/requests/preview': () => previewed,
      'POST /v1/requests': (options) => {
        posted.push(options?.body);
        return { request: { ...frieren, kind: 'UPDATE', title: 'ONE PIECE' }, outcome: 'created' };
      },
    });
    const wrapper = await render();
    await wrapper.get('[data-testid="requests-new"]').trigger('click');
    await wrapper.get('#request-url').setValue('https://anilist.co/anime/21');
    await new Promise((resolve) => setTimeout(resolve, 450));
    await flushPromises();

    expect(wrapper.get('[data-testid="request-preview"]').text()).toContain('ONE PIECE');
    const notice = wrapper.get('[data-testid="requests-existing"]');
    expect(notice.text()).toContain('requests.form.alreadyHere');
    expect(notice.text()).toContain('requests.form.count.ANIME {"count":100}');
    expect(notice.get('a').attributes('href')).toBe('/en/media/one-piece');

    await wrapper.get('[data-testid="requests-form"]').trigger('submit');
    expect(wrapper.get('[data-testid="requests-form-error"]').text()).toBe('requests.form.missingNote');
    expect(posted).toEqual([]);

    await wrapper.get('[data-testid="requests-note"]').setValue('Episodes 101-200');
    await wrapper.get('[data-testid="requests-form"]').trigger('submit');
    await flushPromises();
    expect(posted).toEqual([{ sourceUrl: 'https://anilist.co/anime/21', note: 'Episodes 101-200' }]);

    previewed = {
      ...onePiece,
      title: 'Toradora!',
      existing: {
        ...onePiece.existing,
        media: { id: 'tr', slug: 'toradora', name: 'Toradora!' },
        episodes: 25,
        totalEpisodes: 25,
        complete: true,
      },
    };
    await wrapper.get('[data-testid="requests-new"]').trigger('click');
    await wrapper.get('#request-url').setValue('https://anilist.co/anime/4224');
    await new Promise((resolve) => setTimeout(resolve, 450));
    await flushPromises();

    expect(wrapper.get('[data-testid="requests-existing"]').text()).toContain('requests.form.alreadyComplete');
    expect(wrapper.get('[data-testid="requests-existing"]').text()).toContain(
      'requests.form.episodesOf {"count":25,"total":25}',
    );
    expect(wrapper.find('[data-testid="requests-note"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="requests-form"] button[type="submit"]').attributes('disabled')).toBeDefined();
  });

  test('previews an open request as a vote and clears it when the link changes', async () => {
    userState.isLoggedIn = true;
    route({
      '/v1/requests': () => ({ items: [frieren], total: 1 }),
      '/v1/requests/me': () => allowance,
      'POST /v1/requests/preview': () => ({ ...frieren, activeRequestId: frieren.id }),
    });
    const wrapper = await render();
    await wrapper.get('[data-testid="requests-new"]').trigger('click');
    const input = wrapper.get('#request-url');
    expect(wrapper.findAll('#request-sources li')).toHaveLength(4);
    expect(wrapper.get('#request-sources').text()).toContain('TMDB');
    expect(wrapper.get('#request-sources').text()).toContain('Audible');
    expect(wrapper.get('#request-sources').text()).toContain('requests.category.YOUTUBE');
    await input.setValue(frieren.sourceUrl);
    expect(wrapper.find('#request-sources').exists()).toBe(false);
    await vi.waitFor(() => expect(wrapper.get('[data-testid="request-preview"]').text()).toContain('Frieren'));
    const submit = wrapper.get('[data-testid="requests-form"] button[type="submit"]');
    expect(wrapper.get('#request-preview').text()).toContain('requests.category.ANIME');
    expect(submit.text()).toBe('requests.vote');
    await input.setValue('');
    expect(wrapper.findAll('#request-sources li')).toHaveLength(4);
    expect(wrapper.find('[data-testid="request-preview"]').exists()).toBe(false);
    expect(submit.text()).toBe('requests.form.submit');
  });

  test('the form refuses unsupported sites and asks for a title when the link has none', async () => {
    userState.isLoggedIn = true;
    route({
      '/v1/requests': () => ({ items: [], total: 0 }),
      '/v1/requests/me': () => allowance,
      'POST /v1/requests': () => {
        throw Object.assign(new Error('bad'), { status: 400 });
      },
    });
    const wrapper = await render();
    await wrapper.get('[data-testid="requests-new"]').trigger('click');

    await wrapper.get('#request-url').setValue('https://kitsu.app/anime/21');
    await wrapper.get('[data-testid="requests-form"]').trigger('submit');
    expect(wrapper.get('[data-testid="requests-form-error"]').text()).toBe('requests.form.unsupported');

    await wrapper.get('#request-url').setValue('https://www.themoviedb.org/tv/94796');
    await wrapper.get('[data-testid="requests-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-testid="requests-form-error"]').text()).toBe('requests.form.needsTitle');
    expect(wrapper.find('[data-testid="requests-title"]').exists()).toBe(true);
  });

  test('personal tabs ask anonymous readers to sign in, and fetch own and voted requests when signed in', async () => {
    route({ '/v1/requests': () => ({ items: [], total: 0 }) });
    const anon = await render();

    await anon.get('[data-testid="requests-tab-MINE"]').trigger('click');
    expect(openLoginModal).toHaveBeenCalledWith('content_request');
    await anon.get('[data-testid="requests-tab-VOTED"]').trigger('click');
    expect(openLoginModal).toHaveBeenCalledTimes(2);

    userState.isLoggedIn = true;
    route({
      '/v1/requests': () => ({ items: [], total: 0 }),
      '/v1/requests/me': () => ({
        ...allowance,
        ownIds: [frieren.id],
        votedIds: [frieren.id],
      }),
      '/v1/requests/mine': () => ({ items: [frieren], total: 1 }),
    });
    const signedIn = await render();

    await signedIn.get('[data-testid="requests-tab-MINE"]').trigger('click');
    await flushPromises();
    expect($fetch).toHaveBeenLastCalledWith('/v1/requests/mine', {
      query: { scope: 'OWN', sort: 'TOP', page: 1, take: 24 },
    });
    expect(signedIn.get(`[data-testid="request-${frieren.id}"]`).text()).toContain('Frieren');

    await signedIn.get('[data-testid="requests-tab-VOTED"]').trigger('click');
    await flushPromises();
    expect($fetch).toHaveBeenLastCalledWith('/v1/requests/mine', {
      query: { scope: 'VOTED', sort: 'TOP', page: 1, take: 24 },
    });
  });

  test('votes optimistically, shows a dismissible boost nudge for non-patrons, and rolls back on error', async () => {
    userState.isLoggedIn = true;
    let resolveVote!: (value: unknown) => void;
    const nonPatronAllowance = {
      ...allowance,
      isPatron: false,
      ownCount: 2,
      votedCount: 4,
      boosts: {
        perMonth: 0,
        used: 0,
        remaining: 0,
        resetsAt: '2026-12-01T00:00:00Z',
      },
    };
    route({
      '/v1/requests': () => ({ items: [frieren], total: 1 }),
      '/v1/requests/me': () => ({ ...nonPatronAllowance }),
      [`POST /v1/requests/${frieren.id}/vote`]: () =>
        new Promise((resolve) => {
          resolveVote = (value) => {
            nonPatronAllowance.votedIds = [frieren.id];
            nonPatronAllowance.votedCount = 5;
            resolve(value);
          };
        }),
    });
    const wrapper = await render();

    // Exact totals from `/v1/requests/me` appear on the personal tabs.
    expect(wrapper.get('[data-testid="requests-tab-MINE"]').text()).toContain('2');
    expect(wrapper.get('[data-testid="requests-tab-VOTED"]').text()).toContain('4');

    // Voting must not insert an extra promotion into the row.
    const promo = wrapper.get('[data-testid="requests-boost-nudge"]').element;
    expect(promo.closest('li')).toBeNull();
    await wrapper.get(`[data-testid="request-vote-${frieren.id}"]`).trigger('click');
    expect(wrapper.get(`[data-testid="request-vote-${frieren.id}"]`).text()).toContain('9');
    expect(wrapper.get('[data-testid="requests-boost-nudge"]').element).toBe(promo);

    resolveVote({ ...frieren, voteCount: 4, score: 9 });
    await flushPromises();

    await wrapper.get('[data-testid="requests-boost-nudge-dismiss"]').trigger('click');
    expect(wrapper.find('[data-testid="requests-boost-nudge"]').exists()).toBe(false);
  });

  test('rolls back optimistic vote when the API rejects', async () => {
    userState.isLoggedIn = true;
    route({
      '/v1/requests': () => ({ items: [frieren], total: 1 }),
      '/v1/requests/me': () => ({ ...allowance }),
      [`POST /v1/requests/${frieren.id}/vote`]: () => Promise.reject(new Error('boom')),
    });
    const wrapper = await render();

    await wrapper.get(`[data-testid="request-vote-${frieren.id}"]`).trigger('click');
    await flushPromises();
    expect(wrapper.get(`[data-testid="request-vote-${frieren.id}"]`).text()).toContain('8');
    expect(wrapper.get(`[data-testid="request-vote-${frieren.id}"]`).attributes('aria-pressed')).toBe('false');
  });

  test('confirms withdrawal in a custom modal and seeds search from ?q=', async () => {
    userState.isLoggedIn = true;
    routeState.query = { q: 'Frieren' };
    const ownOpen = { ...frieren, voteCount: 1, boostCount: 0, score: 1 };
    const deleted: string[] = [];
    route({
      '/v1/requests': () => ({
        items: deleted.length ? [] : [ownOpen],
        total: deleted.length ? 0 : 1,
      }),
      '/v1/requests/me': () => ({
        ...allowance,
        ownIds: deleted.length ? [] : [ownOpen.id],
      }),
      [`DELETE /v1/requests/${ownOpen.id}`]: () => {
        deleted.push(ownOpen.id);
      },
    });
    const wrapper = await render();
    expect($fetch).toHaveBeenCalledWith('/v1/requests', {
      query: { status: 'ACTIVE', sort: 'TOP', page: 1, take: 24, q: 'Frieren' },
    });

    await wrapper.get(`[data-testid="request-withdraw-${ownOpen.id}"]`).trigger('click');
    expect(deleted).toEqual([]);
    await wrapper.get('[data-testid="requests-withdraw-confirm"]').trigger('click');
    await flushPromises();
    expect(deleted).toEqual([ownOpen.id]);
    expect(wrapper.find('[data-testid="requests-empty-new"]').exists()).toBe(true);
  });

  test('hides Patreon CTA for patrons/admins, tags own requests, and filters personal tabs by status', async () => {
    userState.isLoggedIn = true;
    userState.isAdmin = true;
    route({
      '/v1/requests': () => ({ items: [frieren], total: 1 }),
      '/v1/requests/me': () => ({ ...allowance, ownIds: [frieren.id] }),
      '/v1/requests/mine': () => ({ items: [frieren], total: 1 }),
    });
    const wrapper = await render();

    expect(wrapper.find('[data-testid="requests-boost-nudge"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="requests-admin-link"]').exists()).toBe(true);
    expect(wrapper.find(`[data-testid="request-yours-${frieren.id}"]`).exists()).toBe(true);

    await wrapper.get('[data-testid="requests-tab-MINE"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="requests-personal-status-DECLINED"]').trigger('click');
    await flushPromises();
    expect($fetch).toHaveBeenLastCalledWith('/v1/requests/mine', {
      query: {
        scope: 'OWN',
        status: 'DECLINED',
        sort: 'TOP',
        page: 1,
        take: 24,
      },
    });
  });

  test('hides new boost button on IN_PROGRESS items, avoids Patreon flash while loading, and jumps to IN_PROGRESS on submit', async () => {
    userState.isLoggedIn = true;
    const inProgressUnboosted = {
      ...frieren,
      id: '33333333-3333-4333-8333-333333333333',
      status: 'IN_PROGRESS',
      title: 'Dandadan',
    };
    const inProgressBoosted = {
      ...frieren,
      id: '44444444-4444-4444-8444-444444444444',
      status: 'IN_PROGRESS',
      title: 'Frieren',
    };
    let resolveAllowance!: (value: unknown) => void;
    route({
      '/v1/requests': () => ({ items: [inProgressUnboosted, inProgressBoosted], total: 2 }),
      '/v1/requests/me': () =>
        new Promise((resolve) => {
          resolveAllowance = resolve;
        }),
      'POST /v1/requests': () => ({
        request: inProgressUnboosted,
        outcome: 'voted',
      }),
    });

    const wrapper = await render();
    // Signed-in users do not see the Patreon CTA flash before `/v1/requests/me` resolves.
    expect(wrapper.find('[data-testid="requests-boost-nudge"]').exists()).toBe(false);

    resolveAllowance({ ...allowance, boostedIds: [inProgressBoosted.id] });
    await flushPromises();

    // Unboosted IN_PROGRESS cannot be newly boosted; already-boosted keeps its Boosted indicator.
    expect(wrapper.find(`[data-testid="request-boost-${inProgressUnboosted.id}"]`).exists()).toBe(false);
    expect(wrapper.find(`[data-testid="request-boost-${inProgressBoosted.id}"]`).exists()).toBe(true);

    // Submitting a link whose request is already IN_PROGRESS switches tabs with a single list fetch.
    $fetch.mockClear();
    await wrapper.get('[data-testid="requests-new"]').trigger('click');
    await wrapper.get('#request-url').setValue('https://anilist.co/anime/171018');
    await wrapper.get('[data-testid="requests-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-testid="requests-tab-IN_PROGRESS"]').attributes('aria-selected')).toBe('true');
    expect($fetch.mock.calls.filter(([url, options]) => url === '/v1/requests' && options?.query)).toHaveLength(1);
  });

  test('links request titles to Nadeshiko media when available, otherwise to the external source URL', async () => {
    const withMedia = {
      ...frieren,
      id: '55555555-5555-4555-8555-555555555555',
      title: 'Dungeon Meshi',
      media: { id: 'media-1', slug: 'dungeon-meshi', name: 'Dungeon Meshi' },
    };
    const withoutUrl = {
      ...frieren,
      id: '66666666-6666-4666-8666-666666666666',
      title: 'Plain Title',
      sourceUrl: 'javascript:alert(1)',
    };
    route({ '/v1/requests': () => ({ items: [withMedia, frieren, withoutUrl], total: 3 }) });
    const wrapper = await render();

    const mediaHeading = wrapper.get(`[data-testid="request-${withMedia.id}"] h2 a`);
    expect(mediaHeading.attributes('href')).toBe('/en/media/dungeon-meshi');
    expect(mediaHeading.text()).toBe('Dungeon Meshi');

    const sourceHeading = wrapper.get(`[data-testid="request-${frieren.id}"] h2 a`);
    expect(sourceHeading.attributes('href')).toBe('https://anilist.co/anime/154587');
    expect(sourceHeading.attributes('target')).toBe('_blank');
    const sourceLink = wrapper.get(`[data-testid="request-${frieren.id}"] a[title="requests.viewSource"]`);
    expect(sourceLink.text()).toBe('AniList');
    expect(sourceLink.attributes('href')).toBe(sourceHeading.attributes('href'));

    expect(wrapper.find(`[data-testid="request-${withoutUrl.id}"] h2 a`).exists()).toBe(false);
    expect(wrapper.get(`[data-testid="request-${withoutUrl.id}"] h2`).text()).toBe('Plain Title');
  });
});
