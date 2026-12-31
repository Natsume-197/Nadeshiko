// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { StudyMemory } from '@brigadasos/nadeshiko-shared/studyApi';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { defineComponent, ref } from 'vue';
import { NOON, settings as settingsOf } from '../../test/study-fixtures';
import type { StudySettings } from '~/utils/study';
import { useStudyMemory } from './useStudyMemory';

const errors = vi.hoisted(() => ({ handleApiError: vi.fn(), useToastError: vi.fn() }));
vi.mock('~/utils/apiError', () => ({ handleApiError: errors.handleApiError }));
vi.mock('~/utils/toast', () => ({ useToastError: errors.useToastError }));
const visibility = ref('visible');
vi.mock('@vueuse/core', async (original) => ({
  ...(await original<typeof import('@vueuse/core')>()),
  useDocumentVisibility: () => visibility,
}));
vi.stubGlobal('userStore', () => ({ userId: '7' }));
vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));

/** What the server says, and what it was asked. */
let memory: StudyMemory;
let isDown: boolean;
let sent: Array<[string, unknown]>;
vi.stubGlobal('$fetch', async (_url: string, { method = 'GET', body = undefined as unknown } = {}) => {
  sent.push([method, body]);
  if (isDown) throw new Error('no connection');
  if (method === 'POST') memory = { ...memory, asked: true };
  return memory;
});

const settings = ref<StudySettings | null>(null);
const failed = ref(false);
const load = vi.fn<() => Promise<void>>();

/** The page with it, once it has looked. */
async function open() {
  let made: ReturnType<typeof useStudyMemory> | undefined;
  const Page = defineComponent({
    setup() {
      made = useStudyMemory({ settings, failed, load });
      return () => null;
    },
  });
  mount(Page);
  await flushPromises();
  return made as ReturnType<typeof useStudyMemory>;
}
const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await flushPromises();
};
/** The look is over, and these are the settings from now on. */
function end(change: Partial<StudySettings>): void {
  memory = { ...memory, asked: false };
  load.mockImplementation(async () => {
    failed.value = false;
    settings.value = settingsOf(change);
  });
}

enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.useFakeTimers();
  memory = { answers: 1240, asked: false };
  isDown = false;
  sent = [];
  visibility.value = 'visible';
  settings.value = settingsOf();
  failed.value = false;
  load.mockReset().mockResolvedValue();
  errors.handleApiError.mockReset();
  errors.useToastError.mockReset();
});
afterEach(() => vi.useRealTimers());

test('knows how many answers there are, and asks no more', async () => {
  const { answers, working } = await open();
  await pass(10_000);
  expect([answers.value, working.value, sent]).toEqual([1240, false, [['GET', undefined]]]);
});

test('it is worked out when they ask, and the settings come with it', async () => {
  const { working, workOut } = await open();
  await workOut();
  expect([working.value, sent.at(-1)]).toEqual([true, ['POST', { reader: 7 }]]);
  await pass(4_000);
  expect([working.value, load.mock.calls.length]).toEqual([true, 0]);

  end({ weightsReviews: 1240, weightsLookedAt: NOON });
  await pass(2_000);
  expect([working.value, settings.value?.weightsReviews]).toEqual([false, 1240]);
  expect(errors.useToastError).not.toHaveBeenCalled();
});

test('one of before they opened the page goes on', async () => {
  memory.asked = true;
  const { working } = await open();
  expect(working.value).toBe(true);
  end({ weightsLookedAt: NOON });
  await pass(2_000);
  expect(working.value).toBe(false);
});

test('it says so when nobody has looked', async () => {
  settings.value = settingsOf({ weightsLookedAt: NOON });
  const { working, workOut } = await open();
  await workOut();
  end({ weightsLookedAt: NOON });
  await pass(2_000);
  expect(working.value).toBe(false);
  expect(errors.useToastError).toHaveBeenCalledExactlyOnceWith('study.memory.failed');
});

test('it says so when it could not be asked for', async () => {
  const { working, workOut } = await open();
  isDown = true;
  await workOut();
  expect(working.value).toBe(false);
  expect(errors.handleApiError).toHaveBeenCalledExactlyOnceWith('study:fit-failed', expect.any(Error), {
    toastKey: 'study.memory.failed',
  });
});

test('it waits for the connection to come back', async () => {
  const { working, workOut } = await open();
  await workOut();
  isDown = true;
  await pass(2_000);
  isDown = false;
  end({ weightsLookedAt: NOON });
  load.mockImplementationOnce(async () => {
    failed.value = true;
  });
  await pass(2_000);
  expect(working.value).toBe(true);
  await pass(2_000);
  expect(working.value).toBe(false);
  expect(errors.useToastError).not.toHaveBeenCalled();
});

test('it asks nothing while they do not see the page', async () => {
  const { workOut } = await open();
  await workOut();
  sent = [];
  visibility.value = 'hidden';
  await pass(10_000);
  expect(sent).toEqual([]);
  visibility.value = 'visible';
  await pass(2_000);
  expect(sent).toHaveLength(1);
});
