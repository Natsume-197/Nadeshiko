// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import { ref, shallowRef, computed, onMounted, onBeforeUnmount } from 'vue';
import Models from './models.vue';
test('queues the selected anime and approves only the displayed preview', async () => {
  const titles = ['One', 'Two'].map((title) => ({
    title,
    publicId: title,
    japanese: title,
    corrections: 0,
    review: 0,
  }));
  const jobs: {
    id: number;
    media: string;
    title: string;
    status: string;
    total: number;
    done: number;
    release: number;
  }[] = [];
  const post = vi.fn();
  const get = vi.fn((url: string, opts?: { body?: { action: string } }) => {
    if (opts?.body) {
      post(opts.body);
      if (opts.body.action === 'queue')
        jobs.push({ id: 4, media: 'Two', title: 'Two', status: 'review', total: 1, done: 1, release: 10 });
      return {};
    }
    if (url.endsWith('/titles')) return { titles };
    if (url.endsWith('/jobs')) return { jobs: [...jobs], workers: [] };
    return { changes: [], release: jobs.length ? { id: 10, version: 'v1', changes: [], status: 'preview' } : null };
  });
  for (const [key, value] of Object.entries({
    ref,
    shallowRef,
    computed,
    onMounted,
    onBeforeUnmount,
    $fetch: get,
    useI18n: () => ({ locale: ref('en'), t: (s: string) => s }),
    useFormat: () => ({ formatNumber: String }),
  }))
    vi.stubGlobal(key, value);
  vi.stubGlobal('confirm', () => true);
  const wrapper = mount(Models, {
    global: {
      stubs: {
        AdminUiCard: { template: '<div><slot/></div>' },
        AdminUiPageHeader: true,
        AdminUiStatStrip: true,
        StudyCardsChanged: true,
        StudyCardsModelReport: true,
        UiBaseIcon: true,
      },
    },
  });
  async function click(text: string) {
    await flushPromises();
    const button = wrapper.findAll('button').find((b) => b.text().startsWith(text));
    expect(button, wrapper.text()).toBeTruthy();
    await button?.trigger('click');
    await flushPromises();
  }
  try {
    await click('Workers');
    expect(wrapper.text()).toContain('Register PC');
    await click('Catalog');
    await wrapper.get('input[type="search"]').setValue('Two');
    expect(wrapper.findAll('.entry')).toHaveLength(1);
    expect(wrapper.get('.entry').text()).toContain('Two');
    await wrapper.get('.entry .action').trigger('click');
    await flushPromises();
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ action: 'queue', media: 'Two' }));
    expect(post).toHaveBeenCalledTimes(1);
    await click('Review');
    expect(wrapper.text()).toContain('No changes');
    expect(wrapper.find('.identity').exists()).toBe(true);
    expect(wrapper.find('.detailbar').exists()).toBe(true);
    await click('Approve and publish');
    expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'approve', id: 4, preview: 10 }));
    await click('Jobs');
    await click('Catalog');
    await wrapper.get('input[type="search"]').setValue('');
    await click('Select all');
    await click('Analyze batch');
    expect(post).toHaveBeenLastCalledWith({ action: 'queueRun', version: 'v1', media: ['One'] });
  } finally {
    wrapper.unmount();
    vi.unstubAllGlobals();
  }
});
