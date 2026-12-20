// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { nextTick } from 'vue';

const handleApiError = vi.fn();
vi.mock('~/utils/apiError', () => ({ handleApiError: (...a: unknown[]) => handleApiError(...a) }));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock('~/utils/toast', () => ({
  useToastSuccess: (...a: unknown[]) => toastSuccess(...a),
  useToastError: (...a: unknown[]) => toastError(...a),
}));

const listAdminEmailBroadcasts = vi.fn();
const estimateAdminEmailBroadcast = vi.fn();
const previewAdminEmailTemplate = vi.fn();
const createAdminEmailBroadcast = vi.fn();
const updateAdminEmailBroadcast = vi.fn();
const deleteAdminEmailBroadcast = vi.fn();
const testAdminEmailBroadcast = vi.fn();
const sendAdminEmailBroadcast = vi.fn();
const cancelAdminEmailBroadcast = vi.fn();
const uploadAdminEmailAsset = vi.fn();

vi.stubGlobal('useNadeshikoSdk', () => ({
  listAdminEmailBroadcasts,
  estimateAdminEmailBroadcast,
  previewAdminEmailTemplate,
  createAdminEmailBroadcast,
  updateAdminEmailBroadcast,
  deleteAdminEmailBroadcast,
  testAdminEmailBroadcast,
  sendAdminEmailBroadcast,
  cancelAdminEmailBroadcast,
  uploadAdminEmailAsset,
}));
vi.stubGlobal('userStore', () => ({ userEmail: 'admin@nadeshiko.co' }));
vi.stubGlobal('useI18n', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
}));
vi.stubGlobal('useFormat', () => ({
  formatNumber: (n: number) => String(n),
  formatDate: (d: unknown) => String(d),
}));

import EmailBroadcastsTab from './EmailBroadcastsTab.vue';

const mounted: { unmount: () => void }[] = [];

function broadcastRow(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    campaignKey: `camp-${id}`,
    subject: `Subject ${id}`,
    previewText: 'Preview line',
    bodyMarkdown: '# Hello',
    ctaLabel: 'Read more',
    ctaUrl: '/en/blog/post',
    audience: 'ALL_OPTED_IN',
    audienceParams: {},
    status: 'DRAFT',
    recipientCount: 100,
    sentCount: 50,
    failedCount: 5,
    error: null,
    sentAt: '2026-12-01T00:00:00Z',
    createdAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

async function flush() {
  for (let i = 0; i < 6; i++) await nextTick();
}

async function render() {
  const wrapper = mount(EmailBroadcastsTab, {
    global: {
      stubs: {
        UiBaseIcon: true,
        Teleport: true,
        CommonBaseModal: {
          props: ['open'],
          template: '<div v-if="open" data-testid="modal"><slot name="header" /><slot /><slot name="footer" /></div>',
        },
        CommonConfirmModal: {
          props: ['visible', 'title', 'description'],
          emits: ['confirm', 'cancel'],
          template:
            '<div v-if="visible" data-testid="confirm-modal"><button data-testid="confirm-ok" @click="$emit(\'confirm\')">ok</button><button data-testid="confirm-cancel" @click="$emit(\'cancel\')">cancel</button></div>',
        },
      },
    },
    attachTo: document.body,
  });
  mounted.push(wrapper);
  await flush();
  return wrapper;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  listAdminEmailBroadcasts.mockResolvedValue({
    items: [
      broadcastRow('d1', { status: 'DRAFT', audience: 'ALL_OPTED_IN' }),
      broadcastRow('s1', { status: 'SENDING', audience: 'ACTIVE_DAYS', audienceParams: { activeDays: 30 } }),
      broadcastRow('sent1', {
        status: 'SENT',
        audience: 'SPECIFIC_USERS',
        audienceParams: { userIds: [1, 2] },
        recipientCount: 0,
      }),
      broadcastRow('f1', { status: 'FAILED', audience: 'PATRONS' }),
      broadcastRow('c1', { status: 'CANCELLED', audience: 'ALL_OPTED_IN' }),
    ],
  });
  estimateAdminEmailBroadcast.mockResolvedValue({ recipientCount: 42 });
  previewAdminEmailTemplate.mockResolvedValue({
    subject: 'Rendered Subject',
    html: '<p>Hello</p>',
    testSent: false,
  });
  createAdminEmailBroadcast.mockResolvedValue(broadcastRow('created-1'));
  updateAdminEmailBroadcast.mockResolvedValue(broadcastRow('d1'));
  deleteAdminEmailBroadcast.mockResolvedValue(undefined);
  testAdminEmailBroadcast.mockResolvedValue(undefined);
  sendAdminEmailBroadcast.mockResolvedValue(undefined);
  cancelAdminEmailBroadcast.mockResolvedValue(undefined);
  uploadAdminEmailAsset.mockResolvedValue({ url: 'https://cdn.nadeshiko.co/img.png' });
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('EmailBroadcastsTab', () => {
  test('loads rows, filters by status, and handles load errors', async () => {
    const wrapper = await render();
    expect(listAdminEmailBroadcasts).toHaveBeenCalledTimes(1);
    expect(wrapper.findAll('[data-testid="broadcasts-row"]')).toHaveLength(5);

    const filterBtns = wrapper
      .findAll('button')
      .filter((b) => b.text().includes('adminEmails.broadcasts.status.DRAFT'));
    expect(filterBtns.length).toBeGreaterThan(0);
    await filterBtns[0]!.trigger('click');
    await flush();
    expect(wrapper.findAll('[data-testid="broadcasts-row"]')).toHaveLength(1);

    listAdminEmailBroadcasts.mockRejectedValueOnce(new Error('network'));
    await (wrapper.vm as unknown as { refresh: () => Promise<void> }).refresh();
    expect(handleApiError).toHaveBeenCalledWith('admin:email-broadcasts-load-failed', expect.any(Error));
  });

  test('opens composer for new draft, runs toolbar, estimates audiences, previews and saves draft', async () => {
    const wrapper = await render();

    await wrapper.find('[data-testid="broadcasts-new"]').trigger('click');
    await flush();

    expect(estimateAdminEmailBroadcast).toHaveBeenCalledWith({
      audience: 'ALL_OPTED_IN',
      audienceParams: {},
    });
    expect(previewAdminEmailTemplate).toHaveBeenCalled();
    expect(wrapper.find('[data-testid="broadcast-estimate"]').text()).toContain('42');

    // Click markdown toolbar buttons and username variable insertion
    const modal = wrapper.find('[data-testid="modal"]');
    const toolbarBtns = modal
      .findAll('button')
      .filter((b) => b.attributes('title')?.startsWith('adminEmails.broadcasts.toolbar.'));
    for (const btn of toolbarBtns) {
      await btn.trigger('click');
    }
    const varBtn = modal.findAll('button').find((b) => b.text().includes('{{username}}'));
    await varBtn?.trigger('click');
    await flush();

    // Advance debounced preview timer
    vi.advanceTimersByTime(500);
    await flush();

    // Switch audience to ACTIVE_DAYS and SPECIFIC_USERS
    const activeBtn = modal
      .findAll('button')
      .find((b) => b.text().includes('adminEmails.broadcasts.audiences.ACTIVE_DAYS'));
    await activeBtn?.trigger('click');
    await flush();
    expect(estimateAdminEmailBroadcast).toHaveBeenLastCalledWith({
      audience: 'ACTIVE_DAYS',
      audienceParams: { activeDays: 90 },
    });

    const specificBtn = modal
      .findAll('button')
      .find((b) => b.text().includes('adminEmails.broadcasts.audiences.SPECIFIC_USERS'));
    await specificBtn?.trigger('click');
    await flush();
    const idsInput = modal.findAll('input').find((i) => i.attributes('placeholder')?.includes('42'));
    await idsInput?.setValue('10, 20 abc');
    await flush();

    // Send test email from composer preview
    previewAdminEmailTemplate.mockResolvedValueOnce({ subject: 'S', html: '<p>ok</p>', testSent: true });
    const sendTestBtn = modal.findAll('button').find((b) => b.text().includes('adminEmails.templates.sendTest'));
    await sendTestBtn?.trigger('click');
    await flush();
    expect(toastSuccess).toHaveBeenCalled();

    // Error on sendTest preview
    previewAdminEmailTemplate.mockRejectedValueOnce(new Error('smtp'));
    await sendTestBtn?.trigger('click');
    await flush();
    expect(handleApiError).toHaveBeenCalledWith('admin:email-broadcast-preview-failed', expect.any(Error));

    // Save draft
    const saveBtn = modal.findAll('button').find((b) => b.text().includes('adminEmails.broadcasts.saveDraft'));
    await saveBtn?.trigger('click');
    await flush();
    expect(createAdminEmailBroadcast).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: 'SPECIFIC_USERS',
        audienceParams: { userIds: [10, 20] },
      }),
    );
    expect(toastSuccess).toHaveBeenCalledWith('adminEmails.broadcasts.savedToast');
  });

  test('edits existing draft, validates required fields, and triggers saveAndSend', async () => {
    const wrapper = await render();
    const editBtn = wrapper.findAll('button').find((b) => b.text().includes('adminNotifications.registry.edit'));
    await editBtn?.trigger('click');
    await flush();

    const modal = wrapper.find('[data-testid="modal"]');
    const textarea = modal.find('textarea');
    await textarea.setValue('   ');

    const saveBtn = modal.findAll('button').find((b) => b.text().includes('adminEmails.broadcasts.saveDraft'));
    await saveBtn?.trigger('click');
    await flush();
    expect(toastError).toHaveBeenCalledWith('adminNotifications.send.missingFields');
    expect(updateAdminEmailBroadcast).not.toHaveBeenCalled();

    await textarea.setValue('Updated body');
    const saveAndSendBtn = modal
      .findAll('button')
      .find((b) => b.text().includes('adminEmails.broadcasts.sendBroadcast'));
    await saveAndSendBtn?.trigger('click');
    await flush();

    expect(updateAdminEmailBroadcast).toHaveBeenCalledWith(
      expect.objectContaining({ broadcastId: 'd1', bodyMarkdown: 'Updated body' }),
    );
    // Confirm send modal is now open
    const confirmBtn = wrapper.find('[data-testid="broadcast-confirm-send"]');
    expect(confirmBtn.exists()).toBe(true);
    await confirmBtn.trigger('click');
    await flush();
    expect(sendAdminEmailBroadcast).toHaveBeenCalledWith('d1');
    expect(toastSuccess).toHaveBeenCalledWith('adminEmails.broadcasts.launchedToast');
  });

  test('handles row actions: cancel, openLog, menu test/send/delete and API errors', async () => {
    const wrapper = await render();

    // Cancel SENDING row
    const cancelBtn = wrapper.findAll('button').find((b) => b.text().includes('adminEmails.broadcasts.cancel'));
    await cancelBtn?.trigger('click');
    await flush();
    expect(cancelAdminEmailBroadcast).toHaveBeenCalledWith('s1');
    expect(toastSuccess).toHaveBeenCalledWith('adminEmails.broadcasts.cancelledToast');

    // Open log from SENT row
    const logBtn = wrapper.findAll('button').find((b) => b.text().includes('adminEmails.broadcasts.viewLog'));
    await logBtn?.trigger('click');
    expect(wrapper.emitted('openCampaignLog')?.[0]).toEqual(['camp-sent1']);

    // Open menu on DRAFT row and toggle closed/open
    const menuBtn = wrapper.find('[data-testid="broadcasts-menu-d1"]');
    await menuBtn.trigger('click');
    await flush();
    await menuBtn.trigger('click');
    await flush();
    await menuBtn.trigger('click');
    await flush();

    // Send test from menu
    const menuTest = wrapper
      .findAll('[role="menuitem"]')
      .find((b) => b.text().includes('adminEmails.templates.sendTest'));
    await menuTest?.trigger('click');
    await flush();
    expect(testAdminEmailBroadcast).toHaveBeenCalledWith({ broadcastId: 'd1', toEmail: 'admin@nadeshiko.co' });

    // Open menu again and delete draft
    await menuBtn.trigger('click');
    await flush();
    const menuDel = wrapper
      .findAll('[role="menuitem"]')
      .find((b) => b.text().includes('adminEmails.broadcasts.deleteDraft'));
    await menuDel?.trigger('click');
    await flush();
    await wrapper.find('[data-testid="confirm-ok"]').trigger('click');
    await flush();
    expect(deleteAdminEmailBroadcast).toHaveBeenCalledWith('d1');
    expect(toastSuccess).toHaveBeenCalledWith('adminEmails.broadcasts.deletedToast');

    // Error paths on cancel and sendTest
    cancelAdminEmailBroadcast.mockRejectedValueOnce(new Error('fail'));
    await cancelBtn?.trigger('click');
    await flush();
    expect(handleApiError).toHaveBeenCalledWith('admin:email-broadcast-cancel-failed', expect.any(Error));
  });

  test('validates image upload type and size and handles paste/file upload', async () => {
    const wrapper = await render();
    await wrapper.find('[data-testid="broadcasts-new"]').trigger('click');
    await flush();

    const fileInput = wrapper.find('input[type="file"]');
    const badFile = new File(['hello'], 'doc.txt', { type: 'text/plain' });
    Object.defineProperty(fileInput.element, 'files', { value: [badFile], configurable: true });
    await fileInput.trigger('change');
    await flush();
    expect(toastError).toHaveBeenCalledWith('adminEmails.broadcasts.imageTypeError');

    const bigFile = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'huge.png', { type: 'image/png' });
    Object.defineProperty(fileInput.element, 'files', { value: [bigFile], configurable: true });
    await fileInput.trigger('change');
    await flush();
    expect(toastError).toHaveBeenCalledWith('adminEmails.broadcasts.imageSizeError');

    const goodFile = new File(['pngdata'], 'shot.png', { type: 'image/png' });
    const textarea = wrapper.find('textarea');
    const pasteEvent = new Event('paste', { cancelable: true }) as unknown as ClipboardEvent;
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: { items: [{ type: 'image/png', getAsFile: () => goodFile }] },
    });
    textarea.element.dispatchEvent(pasteEvent);
    // happy-dom's FileReader finishes on the window's own timers, which the fake timers do not drive, so the upload
    // starts after a real delay that grows on a busy runner. Wait for it instead of assuming a fixed number of ticks.
    await vi.waitFor(() => expect(uploadAdminEmailAsset).toHaveBeenCalled());
  });
});
