// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { reactive, ref } from 'vue';

// Inline the key because static import would precede Nuxt-global stubs. The export-parity test prevents
// drift.
const SSR_IDENTITY_CHECK_KEY = 'nd-ssr-identity-check';
type SsrIdentityCheck = 'none' | 'resolved' | 'failed';

/**
 * Client bootstrap coverage: settled SSR state avoids refetch, unresolved state retries, and identity
 * reconciliation runs on every load. Vitest compiles out the server branch; Playwright covers SSR.
 */
const store = reactive({
  isLoggedIn: false,
  getBasicInfo: vi.fn(),
  applySession: vi.fn(),
  resetAuthState: vi.fn(),
  syncThemePreference: vi.fn(),
  preferences: {} as Record<string, unknown>,
  userId: null as string | null,
  $patch: (change: Record<string, unknown>) => Object.assign(store, change),
});
const reconcileAnalyticsIdentity = vi.fn();
const state = new Map<string, ReturnType<typeof ref>>();

vi.stubGlobal('defineNuxtPlugin', (plugin: unknown) => plugin);
vi.stubGlobal('userStore', () => store);
vi.stubGlobal('reconcileAnalyticsIdentity', reconcileAnalyticsIdentity);
vi.stubGlobal('useState', (key: string, init?: () => unknown) => {
  if (!state.has(key)) state.set(key, ref(init ? init() : undefined));
  return state.get(key)!;
});

/** Hydrates with whatever the server render settled, and runs the plugin. */
async function hydrate(ssrCheck: SsrIdentityCheck | undefined, loggedIn = false, serverRendered = true) {
  state.clear();
  state.set(SSR_IDENTITY_CHECK_KEY, ref(ssrCheck));
  store.isLoggedIn = loggedIn;

  const plugin = (
    (await import('./identity-auth')) as unknown as {
      default: { setup: (app: unknown) => Promise<void> };
    }
  ).default;
  await plugin.setup({ ssrContext: undefined, payload: { serverRendered } });
  // The round trip is deliberately not awaited by the plugin.
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  vi.clearAllMocks();
  store.getBasicInfo = vi.fn(async () => true);
});

describe('a render the server settled', () => {
  test.each([['none'], ['resolved']] as const)('%s spends no round trip re-deriving it', async (ssrCheck) => {
    await hydrate(ssrCheck);

    expect(store.getBasicInfo).not.toHaveBeenCalled();
  });

  test('but still reports who is here, which is how a login gets noticed', async () => {
    // Reconciliation must run even without a fetch to detect signups outside the callback.
    await hydrate('none');

    expect(reconcileAnalyticsIdentity).toHaveBeenCalledWith({ viaCallback: false });
  });

  test('and says this was not an auth landing, which `auth-callback` is for', async () => {
    // Callback evidence belongs to auth-callback, not ordinary page loads.
    await hydrate('resolved');

    expect(reconcileAnalyticsIdentity).toHaveBeenCalledWith({ viaCallback: false });
  });
});

describe('a render the server could NOT settle', () => {
  test('asks the backend, because signed-out here is a fallback and not a fact', async () => {
    await hydrate('failed');

    expect(store.getBasicInfo).toHaveBeenCalled();
  });

  test('asks when there was no server pass at all', async () => {
    // `undefined` is a client-only navigation or a payload without the marker.
    await hydrate(undefined);

    expect(store.getBasicInfo).toHaveBeenCalled();
  });

  test('reports who is here only AFTER the answer arrives', async () => {
    // Identifying first would report the anonymous id and then have to correct
    // it, which is the shape that produced a run of aliased distinct_ids.
    const order: string[] = [];
    store.getBasicInfo = vi.fn(async () => {
      order.push('fetch');
      return true;
    });
    reconcileAnalyticsIdentity.mockImplementation(() => order.push('identify'));

    await hydrate('failed');

    expect(order).toEqual(['fetch', 'identify']);
  });

  test('does not hold hydration open for it', async () => {
    let settle = () => {};
    store.getBasicInfo = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          settle = () => resolve(true);
        }),
    );

    await hydrate('failed');

    expect(store.getBasicInfo).toHaveBeenCalled();
    expect(reconcileAnalyticsIdentity).not.toHaveBeenCalled();
    settle();
  });
});

describe('a page the server did not render', () => {
  const keptCards = { userId: '7', preferences: { mediaNameLanguage: 'JAPANESE' } };

  beforeEach(() => {
    localStorage.clear();
    store.userId = null;
    history.replaceState(null, '', '/en/study/review');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.documentElement.removeAttribute('data-kept');
  });

  test('waits for the answer, since where it leads depends on who is reading', async () => {
    store.getBasicInfo = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      store.isLoggedIn = true;
      return true;
    });

    await hydrate(undefined, false, false);

    expect(store.isLoggedIn).toBe(true);
    expect(reconcileAnalyticsIdentity).toHaveBeenCalled();
  });

  test('is for whoever has their cards on this device when nobody can say, and asks again with a connection', async () => {
    localStorage.setItem('nd-study-offline', JSON.stringify(keptCards));
    store.getBasicInfo = vi.fn(async () => false);

    await hydrate(undefined, false, false);

    expect(store).toMatchObject({ isLoggedIn: true, ...keptCards });
    // They have not lost their session.
    expect(reconcileAnalyticsIdentity).not.toHaveBeenCalled();
    store.getBasicInfo = vi.fn(async () => true);
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(reconcileAnalyticsIdentity).toHaveBeenCalled());
    window.dispatchEvent(new Event('online'));
    expect(store.getBasicInfo).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['at all without a connection', 0, () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)],
    [
      'long when the page itself came from this device',
      1_000,
      () => document.documentElement.toggleAttribute('data-kept'),
    ],
    ['forever for a server that never answers', 4_000, () => {}],
  ])('does not wait %s, on such a device', async (_, patience, given) => {
    given();
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    localStorage.setItem('nd-study-offline', JSON.stringify(keptCards));
    store.getBasicInfo = vi.fn(() => new Promise<boolean>(() => {}));
    let opened = false;
    void hydrate(undefined, false, false).then(() => {
      opened = true;
    });
    await vi.advanceTimersByTimeAsync(patience / 2 || 10);
    expect(opened).toBe(patience === 0);
    await vi.advanceTimersByTimeAsync(patience);
    expect(opened).toBe(true);
    expect(store.userId).toBe('7');
  });

  test('the same goes for a study page that the server rendered without its backend, and for no other', async () => {
    localStorage.setItem('nd-study-offline', JSON.stringify(keptCards));
    store.getBasicInfo = vi.fn(async () => false);
    history.replaceState(null, '', '/en/search/study');
    await hydrate('failed', false, true);
    expect(store.userId).toBeNull();
    history.replaceState(null, '', '/en/study');
    await hydrate('failed', false, true);
    await vi.waitFor(() => expect(store).toMatchObject({ isLoggedIn: true, ...keptCards }));
  });

  test('a page of this device waits again as usual once the server has answered', async () => {
    document.documentElement.toggleAttribute('data-kept', true);
    store.getBasicInfo = vi.fn(async () => true);
    await hydrate(undefined, false, false);
    expect(document.documentElement.hasAttribute('data-kept')).toBe(false);
  });

  test.each([
    ['the server says they are signed out', keptCards, true],
    ['this device keeps no cards', null, false],
  ])('nobody is reading when %s', async (_, kept, answered) => {
    if (kept) localStorage.setItem('nd-study-offline', JSON.stringify(kept));
    store.getBasicInfo = vi.fn(async () => answered);

    await hydrate(undefined, false, false);

    expect(store).toMatchObject({ isLoggedIn: false, userId: null });
  });
});

describe('the payload key', () => {
  test('is the one the plugin actually publishes', async () => {
    // This file drives the plugin through that key; a rename would otherwise
    // make every test above pass against a state nobody reads.
    const mod = await import('./identity-auth');

    expect(mod.SSR_IDENTITY_CHECK_KEY).toBe(SSR_IDENTITY_CHECK_KEY);
  });
});

describe('a reader who arrived signed in', () => {
  test.each([['failed'], [undefined]] as const)('spends no round trip even when the server said %s', async (check) => {
    // Pinia has already restored the signed-in session before this plugin.
    await hydrate(check, true);

    expect(store.getBasicInfo).not.toHaveBeenCalled();
  });

  test('and is still reported, so their return is counted', async () => {
    await hydrate('resolved', true);

    expect(reconcileAnalyticsIdentity).toHaveBeenCalledTimes(1);
  });
});
