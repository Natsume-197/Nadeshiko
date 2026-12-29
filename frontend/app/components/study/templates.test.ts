// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { dragOf } from '~/utils/cardDrag';
import { nextTick, ref } from 'vue';
import { cardTemplatePath } from '#shared/utils/cardTemplates';
import { reviewSchedule, scene, studyCard } from '../../../test/study-fixtures';
import { studyI18n } from '../../../test/study-i18n';
import { useCardDictionaries } from '~/composables/useCardDictionaries';
import { useCardTemplates } from '~/composables/useCardTemplates';
import { useStudyFace } from '~/composables/useStudyFace';
import TemplateCard from './TemplateCard.vue';
import TemplateFrame from './TemplateFrame.vue';
import Verdict from './Verdict.vue';

const captured: unknown[] = [];
vi.mock('~/utils/posthogClient', () => ({
  posthog: { capture: (event: string, details: unknown) => void captured.push([event, details]) },
}));
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useMediaName', () => ({ mediaName: (media: { nameEn: string }) => media.nameEn }));
vi.stubGlobal('useContentRating', () => ({ shouldBlur: (rating: string) => rating === 'QUESTIONABLE' }));
vi.stubGlobal('useTranslationVisibility', () => ({ englishMode: ref('show'), spanishMode: ref('show') }));
vi.stubGlobal('useTranslationLanguages', () => ({ languages: ref(['EN']), dictionaryGlossLanguages: ref(['en']) }));
vi.stubGlobal('useRuntimeConfig', () => ({ public: { cardOrigin: 'https://cards.test' } }));
vi.stubGlobal('useCardTemplates', useCardTemplates);
vi.stubGlobal('useStudyFace', useStudyFace);
vi.stubGlobal('useCardDictionaries', useCardDictionaries);
const user = { customDictionariesFingerprint: null as string | null };
vi.stubGlobal('userStore', () => user);
let found: unknown[] = [];
vi.mock('~/utils/wordLookup', () => ({ fetchWord: async () => ({ candidates: found }) }));
const dark = ref(true);
vi.stubGlobal('useIsDark', () => dark);
const play = vi.fn();
vi.stubGlobal('useSceneAudio', () => ({ play, playing: ref(false) }));

let texts: Record<string, unknown>;
let sample: unknown;
vi.stubGlobal('$fetch', async (url: string) => {
  if (url.endsWith('/sample')) return sample;
  const text = texts[url];
  if (!text) throw new Error(`404 ${url}`);
  return text;
});
const KIKU = `https://cards.test${cardTemplatePath('kiku')}`;
const TEXT = { fields: [], css: '.a{}', front: '{{Expression}}', back: '{{SentenceAudio}}{{Expression}}|{{Tags}}' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  texts = { [`${KIKU}site.json`]: TEXT };
  sample = { card: studyCard() };
  captured.length = 0;
  play.mockReset();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the frame of a template', () => {
  type Sent = Record<string, unknown> & { type: string };

  /** The component, with a page inside that takes notes of what it is told. Out of the document, so that no page loads. */
  async function render(props: Record<string, unknown> = {}) {
    const wrapper = mount(TemplateFrame, {
      props: {
        template: 'kiku',
        card: studyCard(),
        revealed: false,
        front: 'word',
        hideTranslation: false,
        dark: true,
        label: 'Card 1 of 9',
        ...props,
      },
    });
    const sent: Sent[] = [];
    const inside = { postMessage: (message: Sent) => void sent.push(message) };
    Object.defineProperty(wrapper.find('iframe').element, 'contentWindow', { value: inside });
    await flushPromises();
    const say = async (message: Record<string, unknown>, source: unknown = inside) => {
      window.dispatchEvent(
        Object.assign(new Event('message'), { data: { nadeshikoCard: true, ...message }, source, origin: 'null' }),
      );
      await nextTick();
    };
    return { wrapper, sent, say, last: (type: string) => sent.findLast((message) => message.type === type) };
  }

  test('has no origin, and is told nothing about where it is', async () => {
    const { wrapper } = await render();
    expect(wrapper.find('iframe').attributes()).toMatchObject({
      src: `${KIKU}card.html`,
      sandbox: 'allow-scripts',
      referrerpolicy: 'no-referrer',
      title: 'Card 1 of 9',
    });
    wrapper.unmount();
  });

  test('draws the card once the page is up, and again when it is turned', async () => {
    const { wrapper, say, last, sent } = await render();
    expect(sent).toEqual([]);
    await say({ type: 'ready' });
    expect(last('show')).toMatchObject({ turn: 1, html: '<style>.a{}</style>食べる', night: true, back: false });
    await wrapper.setProps({ revealed: true, dark: false });
    const back = last('show');
    expect(back).toMatchObject({ turn: 2, night: false, back: true });
    expect(back?.html).toContain('食べる|nadeshiko');
    expect(back?.bodyClass).not.toContain('nightMode');
    await say({ type: 'shown', turn: 1 });
    expect(wrapper.emitted('shown')).toBeUndefined();
    await say({ type: 'shown', turn: 2 });
    expect(wrapper.emitted('shown')).toHaveLength(1);
    vi.advanceTimersByTime(5000);
    expect(wrapper.emitted('failed')).toBeUndefined();
    wrapper.unmount();
  });

  test('gives up after two seconds, or when the page or the template’s text fails', async () => {
    const slow = await render();
    vi.advanceTimersByTime(1999);
    expect(slow.wrapper.emitted('failed')).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(slow.wrapper.emitted('failed')).toEqual([['slow']]);
    slow.wrapper.unmount();

    const broken = await render();
    await broken.say({ type: 'ready' });
    await broken.say({ type: 'failed', turn: 1 });
    expect(broken.wrapper.emitted('failed')).toEqual([['broken']]);
    broken.wrapper.unmount();

    const absent = await render({ template: 'lapis' });
    expect(absent.wrapper.emitted('failed')).toEqual([['text']]);
    absent.wrapper.unmount();
  });

  test('listens to its own page only', async () => {
    const { wrapper, say, last } = await render();
    await say({ type: 'ready' }, window);
    await say({ type: 'ready', nadeshikoCard: false });
    expect(wrapper.emitted('ready')).toBeUndefined();
    expect(last('show')).toBeUndefined();
    wrapper.unmount();
  });

  test('keeps what the reader chose inside the template, and gives it back next time', async () => {
    const first = await render();
    await first.say({ type: 'ready' });
    expect(first.last('storage')?.entries).toEqual([]);
    await first.say({ type: 'storage', entries: [['theme', 'coffee']] });
    first.wrapper.unmount();
    const second = await render();
    await second.say({ type: 'ready' });
    expect(second.last('storage')?.entries).toEqual([['theme', 'coffee']]);
    // A design cannot fill the site's storage: what it kept before stays.
    await second.say({ type: 'storage', entries: [['theme', 'x'.repeat(70_000)]] });
    second.wrapper.unmount();
    const third = await render();
    await third.say({ type: 'ready' });
    expect(third.last('storage')?.entries).toEqual([['theme', 'coffee']]);
    third.wrapper.unmount();
  });

  test('passes on what the reader does on the card', async () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    const { wrapper, say } = await render({ revealed: true });
    await say({ type: 'ready' });
    await say({ type: 'play', side: 'a', index: 0 });
    expect(wrapper.emitted('play')).toEqual([['https://cdn.test/scene-1.mp3']]);
    await say({ type: 'play', side: 'a', index: 7 });
    expect(wrapper.emitted('play')).toHaveLength(1);

    const link = (url = 'https://jisho.org/') => say({ type: 'link', url });
    await link('javascript:alert(1)');
    await link();
    expect(opened.mock.calls).toEqual([['https://jisho.org/', '_blank', 'noopener,noreferrer']]);
    // One press is one page, however many the template asks for.
    await link();
    expect(opened).toHaveBeenCalledTimes(1);
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2_000);
    // Nobody pressed anything: the template is doing it by itself.
    Object.defineProperty(navigator, 'userActivation', { value: { isActive: false }, configurable: true });
    await link();
    Reflect.deleteProperty(navigator, 'userActivation');
    expect(opened).toHaveBeenCalledTimes(1);
    await link();
    expect(opened).toHaveBeenCalledTimes(2);
    later.mockRestore();

    await say({ type: 'tap' });
    await say({ type: 'key', key: '3' });
    await say({ type: 'swipe', side: 'left' });
    await say({ type: 'swipe', side: 'up' });
    await say({ type: 'answer', side: 'left' });
    await say({ type: 'answer', side: 'up' });
    expect(wrapper.emitted('tap')).toHaveLength(1);
    expect(wrapper.emitted('key')?.[0]).toMatchObject([{ key: '3' }]);
    expect(wrapper.emitted('swipe')).toEqual([['left'], [null]]);
    expect(wrapper.emitted('answer')).toEqual([['left']]);
    wrapper.unmount();
  });

  test('knows the keys of the review and whether it can be dragged, and asks as the reader has it', async () => {
    const { wrapper, say, last } = await render({
      front: 'hint',
      keys: [' ', 'x'],
      drag: { touch: false, mouse: true },
    });
    await say({ type: 'ready' });
    expect(last('show')).toMatchObject({ keys: [' ', 'x'], still: true, mouse: true });
    wrapper.unmount();
    // Away from a review the page has its own few.
    const plain = await render();
    await plain.say({ type: 'ready' });
    expect(plain.last('show')).toMatchObject({ keys: undefined, still: true, mouse: false });
    plain.wrapper.unmount();
  });

  test('has the reader’s dictionaries on the back, in the order of the cards, and the front stays as it was drawn', async () => {
    user.customDictionariesFingerprint = 'stack';
    const says = (id: number) => ({
      dictionary: `custom:${id}`,
      dictionaryName: `Dictionary ${id}`,
      senses: [{ definitions: [{ lang: 'ja', text: `meaning ${id}` }] }],
    });
    found = [{ ...studyCard().word, entries: [says(1), says(2), says(3)] }];
    texts[`https://cards.test${cardTemplatePath('senren')}site.json`] = {
      ...TEXT,
      front: '{{definition}}',
      back: '{{definition}}|{{glossary}}',
    };
    const dictionaries = [
      { id: 'custom:3', on: true },
      { id: 'custom:1', on: false },
    ];
    const { wrapper, say, last } = await render({ template: 'senren', dictionaries });
    await say({ type: 'ready' });
    await flushPromises();
    expect(last('show')?.html).toContain('to eat');
    await wrapper.setProps({ revealed: true });
    const [main, glossary] = String(last('show')?.html).split('|');
    expect(main).toContain('<li data-dictionary="Dictionary 3">');
    expect(glossary).toContain('meaning 2');
    expect(`${main}${glossary}`).not.toContain('meaning 1');
    wrapper.unmount();
    user.customDictionariesFingerprint = null;
    found = [];
  });

  test('has the pictures of the next cards fetched', async () => {
    const { wrapper, say, last } = await render({ ahead: ['https://cdn.test/a.webp'] });
    await say({ type: 'ready' });
    await nextTick();
    expect(last('pictures')).toEqual({ type: 'pictures', urls: ['https://cdn.test/a.webp'] });
    await wrapper.setProps({ ahead: ['https://cdn.test/b.webp'] });
    expect(last('pictures')?.urls).toEqual(['https://cdn.test/b.webp']);
    wrapper.unmount();
  });

  test('covers a sensitive picture for a reader who asked for that', async () => {
    const card = studyCard();
    const shown = scene('scene-1', { contentRating: 'QUESTIONABLE' });
    const { wrapper, say, last } = await render({ card: { ...card, scene: shown }, revealed: true });
    await say({ type: 'ready' });
    expect(last('show')?.html).toContain('|nadeshiko NSFW');
    wrapper.unmount();
  });
});

describe('a card drawn by a template', () => {
  const pressed = vi.fn();
  const StudyTemplateFrame = {
    emits: ['ready', 'shown', 'failed', 'tap', 'play', 'key', 'swipe', 'answer'],
    template: '<div class="frame" />',
    methods: { focus: vi.fn(), press: pressed },
  };
  const card = (n: number) => studyCard(`${n}:たべる:reading`);
  const render = () => {
    const wrapper = mount(TemplateCard, {
      props: {
        template: 'kiku' as const,
        card: card(1),
        revealed: false,
        front: 'word' as const,
        hideTranslation: false,
        label: 'Card 1 of 9',
        next: [card(2)],
        drag: dragOf({ buttons: 2 }),
        ours: false,
        'onUpdate:ours': (ours: boolean) => wrapper.setProps({ ours }),
      },
      global: { components: { StudyVerdict: Verdict }, stubs: { StudyTemplateFrame } },
    });
    const frame = wrapper.findComponent(StudyTemplateFrame);
    const say = async (event: string, value?: unknown) => {
      frame.vm.$emit(event, value);
      await nextTick();
    };
    return { wrapper, say, ours: () => wrapper.props('ours') };
  };

  test('that fails leaves its place to ours, and the next one tries again', async () => {
    const { wrapper, say, ours } = render();
    await say('ready');
    await say('failed', 'slow');
    expect(ours()).toBe(true);
    expect(captured).toEqual([['study_template_failed', { template: 'kiku', reason: 'slow' }]]);
    await wrapper.setProps({ card: card(2) });
    expect(ours()).toBe(false);
    wrapper.unmount();
  });

  test('is not tried again while its page is not there, nor after failing twice in a row', async () => {
    const down = render();
    await down.say('failed', 'slow');
    await down.wrapper.setProps({ card: card(2) });
    expect(down.ours()).toBe(true);
    // It came up in the end: the next card can use it.
    await down.say('ready');
    await down.wrapper.setProps({ card: card(3) });
    expect(down.ours()).toBe(false);
    await down.say('failed', 'broken');
    await down.wrapper.setProps({ card: card(4) });
    expect(down.ours()).toBe(true);
    down.wrapper.unmount();
  });

  test('waits while another kind of card is on the table', async () => {
    const { wrapper, say, ours } = render();
    const stage = () => wrapper.find<HTMLElement>('.card-stage');
    await wrapper.setProps({ idle: true });
    await say('ready');
    await say('shown');
    expect([stage().element.style.display, stage().classes('is-waiting'), ours()]).toEqual(['none', true, false]);
    await wrapper.setProps({ card: card(2), idle: false });
    await say('shown');
    expect([stage().element.style.display, stage().classes('is-waiting')]).toEqual(['', false]);
    wrapper.unmount();
  });

  test('that works in between starts the count again', async () => {
    const { wrapper, say, ours } = render();
    await say('ready');
    for (const n of [2, 3, 4]) {
      await say('failed', 'slow');
      await wrapper.setProps({ card: card(n * 2) });
      expect(ours()).toBe(false);
      await say('shown');
      await wrapper.setProps({ card: card(n * 2 + 1) });
    }
    wrapper.unmount();
  });

  test('waits with a spinner until the first one is drawn', async () => {
    const { wrapper, say } = render();
    expect(wrapper.find('.nd-spinner').exists()).toBe(true);
    await say('shown');
    expect(wrapper.find('.nd-spinner').exists()).toBe(false);
    wrapper.unmount();
  });

  test('turns with a tap, answers with a swipe and hands its keys to the page', async () => {
    const { wrapper, say } = render();
    await say('tap');
    await wrapper.setProps({ revealed: true, card: { ...card(1), schedule: reviewSchedule() } });
    await say('tap');
    expect(wrapper.emitted('reveal')).toHaveLength(1);
    await say('swipe', 'left');
    expect(wrapper.find('.verdict').text()).toBe("Didn't know");
    await say('answer', 'left');
    expect(wrapper.emitted('answer')).toEqual([[1]]);
    await say('key', { key: '3' });
    expect(pressed).toHaveBeenCalledWith({ key: '3' });
    wrapper.unmount();
  });
});
