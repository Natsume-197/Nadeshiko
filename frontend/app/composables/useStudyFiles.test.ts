// @vitest-environment happy-dom
import type { MissingFile } from '@brigadasos/nadeshiko-shared/studyImport';
import { enableAutoUnmount, flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { reactive, ref } from 'vue';
import { fetchFrom } from '../../test/fetch-from';
import { ownFilesServer } from '../../test/own-files-server';
import { studyI18n } from '../../test/study-i18n';
import FilesComing from '~/components/study/FilesComing.vue';
import Missing from '~/components/study/import/Missing.vue';
import Problem from '~/components/study/import/Problem.vue';
import { AnkiRefusedError } from '~/utils/studyImport/ankiRefusal';
import type { OwnFiles } from '~/utils/studyImport/ownFiles';
import { useStudyFiles } from './useStudyFiles';
import { useCanAskAnki } from '~/composables/useCanAskAnki';
import { useFilePick } from '~/composables/useFilePick';

/** From the file on this device to the cards on the server, with what the pages say of it. */

const events: unknown[] = [];
vi.mock('~/utils/posthogClient', () => ({
  posthog: { capture: (event: string, details?: unknown) => void events.push(details ? [event, details] : [event]) },
}));
vi.mock('~/utils/apiError', async (original) => ({
  ...(await original<typeof import('~/utils/apiError')>()),
  handleApiError: vi.fn(),
}));
/** The package that the reader chooses again. */
let chosen: () => Promise<OwnFiles>;
vi.mock('~/utils/studyImport/reading', () => ({ openPackageFiles: () => chosen() }));

const account = reactive({ userId: '7' as string | null });
const offline = { refresh: vi.fn() };
let state: Map<string, ReturnType<typeof ref>>;
vi.stubGlobal('userStore', () => account);
vi.stubGlobal('useOfflineStudy', () => offline);
vi.stubGlobal('useCanAskAnki', useCanAskAnki);
vi.stubGlobal('useFilePick', useFilePick);
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useLocalePath', () => (path: string) => `/en${path}`);
vi.stubGlobal('useFormat', () => ({ formatNumber: (value: number) => value.toLocaleString('en') }));
vi.stubGlobal('useStudyFiles', useStudyFiles);
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!state.has(key)) state.set(key, ref(init()));
  return state.get(key);
});

/** The files with these names on this device, all of 1,000 bytes. */
function device(names: string[], perRequest = 2) {
  const files: OwnFiles = {
    here: async (missing) => missing.filter(([, , name]) => names.includes(name)),
    pack: vi.fn(async (wanted: MissingFile[], reader: number) => {
      const some = wanted.slice(0, perRequest);
      const line = JSON.stringify({ reader, files: some.map(([card, file]) => [card, file, 1_000]) });
      return { count: some.length, body: new Blob([line, '\n', 'x'.repeat(1_000 * some.length)]) };
    }),
    close: vi.fn(),
  };
  return files;
}
const waiting = (count: number) => Array.from({ length: count }, (_, n): MissingFile => [n, 1, `${n}.mp3`, 1_000]);
const names = (count: number) => waiting(count).map(([, , name]) => name);

let server: ReturnType<typeof ownFilesServer>;
/** How the import of the cards goes, each time that somebody asks. */
let imported: string[];
const imports = {
  answer: (_method: string, path: string) =>
    path.includes('/imports/')
      ? { status: 200, body: { import: { status: imported.length > 1 ? imported.shift() : imported[0] } } }
      : null,
};
function withServer(missing: MissingFile[]) {
  server = ownFilesServer(missing);
  vi.stubGlobal('$fetch', vi.fn(fetchFrom(imports, server)));
}

const ask = vi.fn();
/** Every page has the line that says how they come; the one to import, what is missing. */
function open() {
  let files = {} as ReturnType<typeof useStudyFiles>;
  const Page = {
    components: { FilesComing, Missing },
    setup: () => {
      files = useStudyFiles();
      return { ask };
    },
    template: '<div><FilesComing /><Missing :open-anki="ask" /></div>',
  };
  const page = mount(Page, {
    global: {
      components: { NuxtLink: RouterLinkStub, StudyImportProblem: Problem },
      stubs: { UiBaseIcon: true },
    },
  });
  return {
    files,
    text: () => page.text(),
    find: (what: string) => page.find(what),
    at: (id: string) => page.find(`[data-testid="${id}"]`),
  };
}
enableAutoUnmount(afterEach);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  state = new Map();
  events.length = 0;
  imported = ['done'];
  account.userId = '7';
  offline.refresh.mockClear();
  ask.mockReset();
  withServer(waiting(5));
});
afterEach(() => vi.useRealTimers());

/** Moves the clock on until this is so. */
async function until(so: () => boolean): Promise<void> {
  for (let second = 0; second < 100 && !so(); second++) await vi.advanceTimersByTimeAsync(1_000);
  await flushPromises();
  expect(so()).toBe(true);
}
/** Until they are all sent, or it stops. */
const settle = (files: ReturnType<typeof useStudyFiles>) => until(() => files.sending.value === null);

describe('the files of an import', () => {
  test('come once its cards are here, and the reader sees how many', async () => {
    imported = ['applying', 'failed', 'applying', 'done'];
    // The second request takes its time.
    let arrive = () => {};
    const slow = new Promise<void>((resolve) => (arrive = resolve));
    const answer = server.answer.bind(server);
    server.answer = async (method, path, body) => {
      if (method === 'POST' && server.requests.length === 1) await slow;
      return answer(method, path, body);
    };
    const { files, text, find, at } = open();
    const from = device(names(5));
    files.hold(from, '1');
    expect(files.sending.value).toBeNull();
    files.bring('1');
    await flushPromises();
    expect(find('[role="status"]').text()).toContain('keep this tab open');
    expect(from.pack).not.toHaveBeenCalled();

    await until(() => at('study-files-coming').attributes('value') === '0.4');
    expect(text()).toContain('2 of 5');
    arrive();
    await settle(files);
    expect(server.requests).toEqual([2, 2, 1]);
    expect(find('[role="status"]').text()).toBe('Your pictures and sounds are here.');
    expect(files.here.value).toMatchObject({ files: 5, missing: 0 });
    expect(from.close).toHaveBeenCalled();
    expect(events).toEqual([['study_files_brought', { files: 5 }]]);
    // The cards on this device have to learn of them.
    expect(offline.refresh).toHaveBeenCalled();
    expect(at('study-import-missing').exists()).toBe(false);
  });

  test('that the reader does not want, or of another import, are let go', async () => {
    const { files } = open();
    const [first, second] = [device([]), device([])];
    files.hold(first, '1');
    files.hold(second, '2');
    expect(first.close).toHaveBeenCalled();
    files.bring('1');
    expect(files.sending.value).toBeNull();
    files.drop();
    expect(second.close).toHaveBeenCalled();
  });

  test.each(['undone', 'receiving'])('do not come when it ends %s', async (status) => {
    imported = [status];
    const { files } = open();
    const from = device(names(5));
    files.hold(from, '1');
    files.bring('1');
    await settle(files);
    expect([server.requests, files.problem.value]).toEqual([[], null]);
    expect(from.close).toHaveBeenCalled();
  });

  test('that its file does not have stay waiting', async () => {
    const { files, find, at } = open();
    files.hold(device(names(3)), '1');
    files.bring('1');
    await settle(files);
    expect(files.problem.value).toBeNull();
    expect(at('study-import-missing').text()).toContain('2 pictures and sounds of your cards have not come');
    // Not all of them, then.
    expect(find('[role="status"]').text()).toBe('');
  });

  test('stop with the session, for the next reader to find nothing', async () => {
    const { files } = open();
    const [coming, held] = [device(names(5)), device([])];
    files.hold(coming, '1');
    files.bring('1');
    files.hold(held, '2');
    account.userId = null;
    await flushPromises();
    expect([files.sending.value, files.here.value]).toEqual([null, null]);
    expect(held.close).toHaveBeenCalled();
    await until(() => vi.mocked(coming.close).mock.calls.length > 0);
    expect(server.requests).toEqual([]);
  });
});

describe('when they are cut short', () => {
  const pick = async (page: ReturnType<typeof open>) => {
    const input = page.at('study-import-missing-file');
    Object.defineProperty(input.element, 'files', { value: [new File(['PK'], 'deck.apkg')], configurable: true });
    await input.trigger('change');
    await flushPromises();
    await settle(page.files);
  };

  test('by the connection, the same file brings the rest', async () => {
    let requests = 0;
    server.fails = (method) => (method === 'POST' && ++requests === 2 ? 502 : undefined);
    const page = open();
    page.files.hold(device(names(5)), '1');
    page.files.bring('1');
    await settle(page.files);
    expect(page.files.problem.value).toBe('lost');
    expect(page.at('study-import-missing').text()).toContain('It was cut short');
    expect(page.find('[role="status"]').text()).toBe('');

    chosen = async () => device(names(5));
    await pick(page);
    expect(server.requests).toEqual([2, 2, 1]);
    expect(page.at('study-import-missing').exists()).toBe(false);
  });

  test('another file is not enough, nor one that is not from Anki', async () => {
    const page = open();
    await page.files.load();
    await flushPromises();
    expect(page.at('study-import-missing').text()).toContain('Choose your Anki file again');
    chosen = async () => device(['other.mp3']);
    await pick(page);
    expect(page.find('[role="alert"]').text()).toContain('does not have the ones that are missing');
    chosen = () => Promise.reject(new Error('not a package'));
    await pick(page);
    expect(page.files.problem.value).toBe('other');
  });

  test('they can come from the Anki that is open, which says why when it does not let us', async () => {
    const page = open();
    await page.files.load();
    await flushPromises();
    ask.mockRejectedValueOnce(new AnkiRefusedError('permission_denied'));
    await page.at('study-import-missing-live').trigger('click');
    await flushPromises();
    expect(page.at('study-import-problem').exists()).toBe(true);

    ask.mockResolvedValueOnce(async (action: string) =>
      action === 'getMediaFilesNames' ? names(5) : btoa('x'.repeat(1_000)),
    );
    await page.at('study-import-missing-live').trigger('click');
    await flushPromises();
    await settle(page.files);
    expect(server.kept.size).toBe(5);
  });

  test('by the room, it says how much they take, and the reader can leave the rest', async () => {
    server.limit = 3_500;
    const page = open();
    page.files.hold(device(names(5)), '1');
    page.files.bring('1');
    await settle(page.files);
    expect(page.at('study-import-missing').text()).toContain('yours take up 3 KB already');
    expect(page.at('study-import-missing-file').exists()).toBe(false);
    await page.at('study-import-missing-leave').trigger('click');
    await flushPromises();
    expect(page.at('study-import-missing').exists()).toBe(false);
    expect(server.kept.size).toBe(3);
  });

  test('ones that came some other way are not sent again and again', async () => {
    const page = open();
    const from = device(names(5));
    const pack = from.pack;
    // Another tab brings them all while this one gets the first ready.
    from.pack = async (...all) => {
      const packed = await pack(...all);
      server.missing = [];
      return packed;
    };
    page.files.hold(from, '1');
    page.files.bring('1');
    await settle(page.files);
    expect([server.requests, page.files.problem.value]).toEqual([[2], null]);
  });

  test('a server that does not keep them is not asked for ever', async () => {
    const page = open();
    // Always waiting for the same ones.
    Object.defineProperty(server, 'missing', { get: () => waiting(5), set: () => {} });
    server.kept.set = () => server.kept;
    const answer = server.answer.bind(server);
    server.answer = async (method, path, body) =>
      method === 'POST' ? { status: 200, body: { saved: 0, full: false } } : answer(method, path, body);
    page.files.hold(device(names(5)), '1');
    page.files.bring('1');
    await settle(page.files);
    expect(page.files.problem.value).toBe('lost');
  });
});

test('all of them can be deleted, and the cards on this device learn of it', async () => {
  server.missing = [];
  server.kept.set('1:0', 5_000_000);
  const { files } = open();
  await files.load();
  expect(files.here.value).toMatchObject({ files: 1, bytes: 5_000_000 });
  await files.remove();
  expect(server.kept.size).toBe(0);
  expect(files.here.value).toMatchObject({ files: 0 });
  expect(events).toEqual([['study_files_deleted']]);
  expect(offline.refresh).toHaveBeenCalled();
});
