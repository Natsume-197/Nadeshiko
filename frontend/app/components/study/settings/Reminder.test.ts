// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, test, vi } from 'vitest';
import { reactive } from 'vue';
import { importedByNuxt, studyComponents, studyStubs } from '../../../../test/study-components';
import { settings } from '../../../../test/study-fixtures';
import { studyI18n } from '../../../../test/study-i18n';
import * as ownWays from '~/composables/useOwnWays';
import * as studyChoices from '~/composables/useStudyChoices';
import type { ReminderState } from '~/utils/studyReminder';
import Reminder from './Reminder.vue';

const account = reactive({ userId: 7, preferences: {} as Record<string, unknown> });
importedByNuxt(ownWays, studyChoices);
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({ formatNumber: String }));
vi.stubGlobal('useCardTemplates', () => ({ offered: [] }));
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('userStore', () => account);
const api = vi.fn();
vi.stubGlobal('$fetch', api);
vi.mock('~/utils/study', async (original) => ({
  ...(await original<typeof import('~/utils/study')>()),
  deviceTimeZone: () => 'Asia/Tokyo',
}));

const state = (some: Partial<ReminderState> = {}): ReminderState => ({
  site: true,
  email: false,
  emails: true,
  quiet: false,
  ...some,
});
async function render(reminder: { hour: number } | null, options = {}) {
  const page = mount(Reminder, {
    props: { settings: settings({ options: { ...settings().options, reminder, ...options } }) },
    global: { components: studyComponents, stubs: studyStubs },
  });
  await flushPromises();
  return page;
}
const at = (page: Awaited<ReturnType<typeof render>>, id: string) => page.find(`[data-testid="${id}"]`);
const chosen = (page: Awaited<ReturnType<typeof render>>) =>
  at(page, 'study-set-reminder')
    .findAll('option')
    .find((one) => one.attributes('selected') !== undefined)
    ?.text();

beforeEach(() => {
  api.mockReset().mockResolvedValue(state());
  account.preferences = {};
});

test('is off at first, asks nothing, and goes by the clock of the device', async () => {
  const page = await render(null);
  expect(api).not.toHaveBeenCalled();
  expect(chosen(page)).toBe('Off');
  expect(at(page, 'study-set-reminder-email').exists()).toBe(false);

  await at(page, 'study-set-reminder').setValue('8:00 PM');
  expect(page.emitted('save')).toEqual([[{ options: { reminder: { hour: 20 } }, timeZone: 'Asia/Tokyo' }]]);
});

test('saves another hour, leaves a time zone they chose, and turns off', async () => {
  const page = await render({ hour: 9 }, { autoTimeZone: false });
  // One that is not of the usual ones stays among them.
  expect(chosen(page)).toBe('9:00 AM');
  await at(page, 'study-set-reminder').setValue('10:00 PM');
  await at(page, 'study-set-reminder').setValue('Off');
  expect(page.emitted('save')).toEqual([[{ options: { reminder: { hour: 22 } } }], [{ options: { reminder: null } }]]);
});

test('the email is the switch of the notification settings', async () => {
  account.preferences = { productEmails: { enabled: true, recap: false } };
  const page = await render({ hour: 9 });
  api.mockResolvedValue(state({ email: true }));
  await at(page, 'study-set-reminder-email').trigger('click');
  await flushPromises();

  expect(api).toHaveBeenLastCalledWith('/v1/user/study/reminder', {
    method: 'PATCH',
    body: { email: true, reader: 7 },
  });
  expect(at(page, 'study-set-reminder-email').attributes('aria-checked')).toBe('true');
  expect(account.preferences).toEqual({ productEmails: { enabled: true, recap: false, study: true } });
});

test('shows it off for whoever turned it off from an email, as soon as they are back', async () => {
  api.mockResolvedValue(state({ email: true }));
  const page = await render({ hour: 9 });
  expect(at(page, 'study-set-reminder-email').attributes('aria-checked')).toBe('true');

  api.mockResolvedValue(state({ emails: false }));
  window.dispatchEvent(new Event('focus'));
  await flushPromises();
  expect(at(page, 'study-set-reminder-email').attributes('aria-checked')).toBe('false');
  expect(at(page, 'study-set-reminder-email').attributes('disabled')).toBeDefined();
  expect(at(page, 'study-reminder-off').text()).toContain('You have turned off all our emails');
  expect(at(page, 'study-reminder-off').get('a').attributes('href')).toBe('/user/notifications');
});

test('says that it has gone quiet, and how it comes back', async () => {
  api.mockResolvedValue(state({ quiet: true }));
  expect(at(await render({ hour: 9 }), 'study-reminder-quiet').text()).toContain('It comes back when you review again');
  expect(at(await render(null), 'study-reminder-quiet').exists()).toBe(false);
});
