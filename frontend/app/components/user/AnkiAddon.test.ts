// @vitest-environment happy-dom
import type { AnkiLink, AnkiLinks } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { reactive, ref } from 'vue';
import { ankiAddonServer, ankiLink } from '../../../test/anki-addon-server';
import { fetchFrom } from '../../../test/fetch-from';
import { studyI18n } from '../../../test/study-i18n';
import { useAnkiAddon } from '~/composables/useAnkiAddon';

const copyToClipboard = vi.fn();
vi.mock('~/utils/media', async (original) => ({
  ...(await original<typeof import('~/utils/media')>()),
  copyToClipboard: (text: string) => copyToClipboard(text),
}));
const updateUserPreferences = vi.fn(async () => {});
const account = reactive({ userId: '7', isLoggedIn: true, preferences: {} });
let place = '';
let state: ReturnType<typeof ref>;
vi.stubGlobal('userStore', () => account);
vi.stubGlobal('useNadeshikoSdk', () => ({ updateUserPreferences }));
let cardOrigin = '';
vi.stubGlobal('useRuntimeConfig', () => ({ public: { ankiAddon: place, cardOrigin } }));
vi.stubGlobal('useState', () => state);
vi.stubGlobal('useAnkiAddon', useAnkiAddon);
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({ formatNumber: String, formatRelativeTime: () => '2 hours ago' }));
const newDeck = ref(null);
vi.stubGlobal('useNewDeck', () => newDeck);

import Steps from '../study/anki/Steps.vue';
import AnkiAddon from './AnkiAddon.vue';

let server: ReturnType<typeof ankiAddonServer>;
let card: VueWrapper;
const at = (name: string) => card.find(`[data-testid="anki-addon${name && `-${name}`}"]`);

async function show(links: AnkiLink[], notes: AnkiLinks['notes'] = [], onHold = false) {
  server = Object.assign(ankiAddonServer(links, notes), { onHold });
  vi.stubGlobal('$fetch', fetchFrom(server));
  card = mount(AnkiAddon, {
    attachTo: document.body,
    global: {
      components: { StudyAnkiSteps: Steps },
      stubs: {
        UiBaseIcon: true,
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        CommonConfirmModal: {
          props: ['visible', 'description'],
          emits: ['confirm', 'cancel'],
          template:
            '<div v-if="visible" data-testid="sure"><p><slot>{{ description }}</slot></p><button @click="$emit(\'confirm\')">yes</button></div>',
        },
      },
    },
  });
  await flushPromises();
}

const waiting = { id: 'a', word: '犬', error: null, at: 2 };
const refused = { id: 'b', word: '猫', error: 'duplicate' as const, at: 1 };

beforeEach(() => {
  vi.clearAllMocks();
  account.preferences = {};
  place = '';
  state = ref(null);
});
afterEach(() => card.unmount());

describe('without an Anki', () => {
  test('says nothing while there is nowhere to get the add-on from', async () => {
    await show([]);
    expect(at('').exists()).toBe(false);
  });

  test('explains how to connect it, with the code that Anki asks for', async () => {
    place = '1234567890';
    await show([]);
    expect(at('').text()).toContain('How to connect it');
    expect(card.findAll('li')).toHaveLength(0);

    await at('toggle').trigger('click');
    expect(at('toggle').attributes('aria-expanded')).toBe('true');
    expect(card.findAll('li')).toHaveLength(3);
    expect(card.find('code').text()).toBe(place);
    await at('copy').trigger('click');
    expect(copyToClipboard).toHaveBeenCalledExactlyOnceWith(place);
  });

  test('gives the file while it is not in AnkiWeb', async () => {
    place = 'https://example.com/nadeshiko-1.0.0.ankiaddon';
    await show([]);
    await at('toggle').trigger('click');
    expect(card.find(`a[href="${place}"]`).attributes('download')).toBeDefined();
    expect(card.find('code').exists()).toBe(false);
  });
});

test('leads to the deck that is reviewed here too, where there can be one', async () => {
  await show([ankiLink()]);
  expect(at('deck').exists()).toBe(false);
  card.unmount();
  cardOrigin = 'https://cards.test';
  await show([ankiLink()]);
  await at('deck').trigger('click');
  expect(newDeck.value).toEqual({ way: 'anki' });
  newDeck.value = null;
  await at('toggle').trigger('click');
  await at('words-decks').trigger('click');
  expect(newDeck.value).toEqual({ way: 'anki' });
  cardOrigin = '';
});

describe('with one', () => {
  test('is a line, also where there is nothing to install', async () => {
    await show([ankiLink()]);
    expect(at('about').text()).toBe('Synced 2 hours ago');
    expect(at('words').exists()).toBe(false);
  });

  test('says so when it has never synced', async () => {
    await show([ankiLink({ seenAt: null })]);
    expect(at('about').text()).toBe(studyI18n.t('ankiAddon.never'));
  });

  test('counts the notes on their way, which can be taken away', async () => {
    await show([ankiLink()], [waiting]);
    expect(at('about').text()).toBe('Synced 2 hours ago · 1 note waiting');
    await at('toggle').trigger('click');
    expect(at('refused').exists()).toBe(false);

    await at('waiting').find('button').trigger('click');
    await flushPromises();
    expect(server.notes).toEqual([]);
    expect(at('waiting').exists()).toBe(false);
  });

  test.each([
    [false, 'ankiAddon.waitingAbout'],
    [true, 'ankiAddon.hold.about'],
  ])('says when they go in, also when nothing does (%s)', async (onHold, about) => {
    await show([ankiLink()], [waiting], onHold);
    await at('toggle').trigger('click');
    expect(at('waiting').find('p').text()).toBe(studyI18n.t(about));
  });

  test('is open when Anki refused one, and says why', async () => {
    await show([ankiLink()], [waiting, refused]);
    expect(at('refused').text()).toContain('猫');
    expect(at('refused').text()).toContain(studyI18n.t('ankiAddon.errors.duplicate'));
    expect(at('waiting').text()).not.toContain('猫');
  });

  test('each thing it brings can be turned off', async () => {
    await show([ankiLink()]);
    await at('toggle').trigger('click');
    expect((at('words').element as HTMLInputElement).checked).toBe(true);
    await at('reviews').setValue(false);
    expect(updateUserPreferences).toHaveBeenCalledExactlyOnceWith({ ankiAddon: { words: true, reviews: false } });
  });

  test('disconnecting is asked first, and says where the notes that wait will go', async () => {
    await show([ankiLink()], [waiting]);
    await at('toggle').trigger('click');
    await at('disconnect').trigger('click');
    expect(card.find('[data-testid="sure"]').text()).toContain(studyI18n.t('ankiAddon.lastWaiting'));
    expect(server.links).toHaveLength(1);

    await card.find('[data-testid="sure"] button').trigger('click');
    await flushPromises();
    expect(server.links).toEqual([]);
    expect(at('').exists()).toBe(false);
  });

  test('with two, the notes that wait still have somewhere to go', async () => {
    await show(
      [ankiLink(), ankiLink({ id: '2', about: { anki: '25.9.2', addon: '1.0.0', system: 'Windows' } })],
      [waiting],
    );
    await at('toggle').trigger('click');
    const leave = card.findAll('[data-testid="anki-addon-disconnect"]');
    expect(leave.map((button) => button.text())).toEqual([
      'Disconnect · Anki on Linux',
      'Disconnect · Anki on Windows',
    ]);
    await leave[1]?.trigger('click');
    const question = card.find('[data-testid="sure"]').text();
    expect(question).toContain('Anki on Windows · Synced');
    expect(question).not.toContain(studyI18n.t('ankiAddon.lastWaiting'));
    await card.find('[data-testid="sure"] button').trigger('click');
    await flushPromises();
    expect(server.links.map(({ id }) => id)).toEqual(['1']);
  });
});

test('finds out that it was connected when they come back to the page', async () => {
  place = '1234567890';
  await show([]);
  server.links = [ankiLink()];
  document.dispatchEvent(new Event('visibilitychange'));
  const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
  await flushPromises();
  expect(at('about').exists()).toBe(false);
  visible.mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  await flushPromises();
  expect(at('about').text()).toBe('Synced 2 hours ago');
});
