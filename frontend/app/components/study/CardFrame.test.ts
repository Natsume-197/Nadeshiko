// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { nextTick } from 'vue';
import { CARD_TOUCH } from '~/utils/cardFrame';
import CardFrame from './CardFrame.vue';

enableAutoUnmount(afterEach);

/** What the page in the frame was told. */
let told: Array<Record<string, unknown>> = [];
const inside = { postMessage: (message: Record<string, unknown>) => told.push(message) };
beforeEach(() => {
  told = [];
  vi.useFakeTimers();
  Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', { configurable: true, get: () => inside });
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(HTMLIFrameElement.prototype, 'contentWindow');
});

const side = (html: string, back = false) => ({ html, bodyClass: 'card', back, isOwn: true });

async function render() {
  const wrapper = mount(CardFrame, {
    attachTo: document.body,
    props: { src: 'about:blank', side: side('one'), dark: false, storageKey: 'kept', label: 'Card' },
  });
  const frame = () => wrapper.find('iframe');
  const say = async (type: string, more: Record<string, unknown> = {}) => {
    const data = { nadeshikoCard: true, type, ...more };
    window.dispatchEvent(Object.assign(new Event('message'), { data, source: inside }));
    await nextTick();
  };
  const drawn = () => told.findLast(({ type }) => type === 'show');
  /** Our page comes up in the frame, and draws what it was told. */
  const comeUp = async () => {
    await say('ready');
    await say('shown', { turn: drawn()?.turn });
  };
  /** It goes away. By then nobody knows where the message came from. */
  const leave = async (name = told.findLast(({ type }) => type === 'storage')?.name) => {
    const data = { nadeshikoCard: true, type: 'left', name };
    window.dispatchEvent(Object.assign(new Event('message'), { data, source: null }));
    await nextTick();
    return name;
  };
  const wait = async (ms: number) => {
    vi.advanceTimersByTime(ms);
    await nextTick();
  };
  await comeUp();
  return { wrapper, frame, say, drawn, comeUp, leave, wait, failed: () => wrapper.emitted('failed')?.flat() ?? [] };
}

test('what the reader does in the card is heard on the page', async () => {
  const { frame, say } = await render();
  const heard = vi.fn();
  window.addEventListener(CARD_TOUCH, ({ target }) => heard(target), { once: true });
  await say('touch');
  expect(heard).toHaveBeenCalledWith(frame().element);
});

test('it can be bigger or smaller as a whole, and still fills its place', async () => {
  const { wrapper, frame } = await render();
  const style = () => frame().attributes('style') ?? '';
  expect(style()).toBe('');
  await wrapper.setProps({ zoom: 1.25 });
  expect(style()).toBe('width: 80%; height: 80%; transform: scale(1.25);');
  await wrapper.setProps({ zoom: 0.8 });
  expect(style()).toBe('width: 125%; height: 125%; transform: scale(0.8);');
  await wrapper.setProps({ zoom: 1 });
  expect(style()).toBe('');
});

describe('in the phone that Chrome imitates, where a page of its own process is smaller than its frame', () => {
  const HERE = 'http://cards.localhost:3100/d/a/card.html';
  const policy = { headers: { 'Content-Security-Policy': "sandbox allow-scripts; default-src 'none'" } };
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(405);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<head></head>', policy)),
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const settle = async () => {
    await vi.advanceTimersByTimeAsync(100);
    await nextTick();
  };

  test('what readers get stays shut in, whatever a card says of its size', async () => {
    const { wrapper, frame, say } = await render();
    await wrapper.setProps({ src: 'about:blank#other' });
    await say('size', { width: 169 });
    await settle();
    expect([frame().attributes('sandbox'), frame().attributes('src')]).toEqual(['allow-scripts', 'about:blank#other']);
    expect(fetch).not.toHaveBeenCalled();
  });

  test('on this computer the same page comes again as text, and draws the card that is there', async () => {
    const { wrapper, frame, say, comeUp, drawn, failed } = await render();
    await wrapper.setProps({ src: HERE });
    await comeUp();
    await say('size', { width: 405 });
    await settle();
    expect(frame().attributes('sandbox')).toBe('allow-scripts');

    await say('size', { width: 169 });
    await settle();
    expect(frame().attributes('sandbox')).toBeUndefined();
    expect(decodeURIComponent(frame().attributes('src') ?? '')).toContain(`<base href="${HERE}">`);
    told = [];
    await comeUp();
    expect([drawn()?.html, failed()]).toEqual(['one', []]);

    // From then on the next frames begin like that.
    await wrapper.setProps({ src: `${HERE}?next` });
    expect(frame().attributes('src')).toMatch(/^data:text\/html/);
  });
});

describe('while something else is on the table', () => {
  test('nothing is left in the page, which has all the time there is', async () => {
    const { wrapper, say, drawn, wait, failed } = await render();
    await wrapper.setProps({ idle: true });
    expect(drawn()?.html).toBe('');
    told = [];
    await wait(10_000);
    await wrapper.setProps({ side: side('two') });
    expect([failed(), told]).toEqual([[], []]);

    await wrapper.setProps({ idle: false });
    expect(drawn()?.html).toBe('two');
    await say('shown', { turn: drawn()?.turn });
    await wait(10_000);
    expect(failed()).toEqual([]);
    await wrapper.setProps({ idle: true });
    await wrapper.setProps({ idle: false });
    await wait(2_000);
    expect(failed()).toEqual(['slow']);
  });

  test('a page that it left somewhere else is another one when its turn comes', async () => {
    const { wrapper, frame, drawn, comeUp, leave } = await render();
    await wrapper.setProps({ idle: true });
    const first = frame().element;
    await leave();
    await wrapper.setProps({ side: side('two') });
    expect(frame().element).toBe(first);
    await wrapper.setProps({ idle: false });
    expect(frame().element).not.toBe(first);
    await comeUp();
    expect(drawn()?.html).toBe('two');
  });
});

describe('a card that takes its page somewhere else', () => {
  test('is found out, and the next side has a page of its own', async () => {
    const { wrapper, frame, drawn, comeUp, leave, wait, failed } = await render();
    const first = frame().element;
    first.focus();
    const name = await leave();
    expect(failed()).toEqual(['broken']);
    // The keys would go to whatever is there now.
    expect(document.activeElement).toBe(document.body);
    expect(frame().isVisible()).toBe(false);

    await wrapper.setProps({ side: side('two', true) });
    expect(frame().element).not.toBe(first);
    expect(frame().isVisible()).toBe(true);
    await comeUp();
    expect(drawn()?.html).toBe('two');
    // Taken out of the page, the one before says goodbye too.
    await leave(name);
    await wait(5_000);
    expect(failed()).toEqual(['broken']);
    expect(wrapper.emitted('shown')).toHaveLength(2);
  });

  test('is not drawn again when it only loads it again: it would never end', async () => {
    const { frame, say, leave, failed } = await render();
    await leave();
    told = [];
    await say('ready');
    expect([failed(), told, frame().isVisible()]).toEqual([['broken'], [], false]);
  });
});

describe('a page that draws nothing', () => {
  test('is found out by somebody in a hurry too', async () => {
    const { wrapper, wait, failed } = await render();
    for (const html of ['two', 'three', 'four']) {
      await wrapper.setProps({ side: side(html) });
      await wait(700);
    }
    expect(failed()).toEqual(['slow']);
    expect(told.at(-1)).toEqual({ type: 'here' });
    // It does not answer either: whatever stopped it, the next one starts afresh.
    const before = wrapper.find('iframe').element;
    await wait(1_000);
    expect(failed()).toEqual(['slow', 'broken']);
    await wrapper.setProps({ side: side('five') });
    expect(wrapper.find('iframe').element).not.toBe(before);
  });

  test('is not one that is busy with what the reader left behind', async () => {
    const { wrapper, say, drawn, wait, failed } = await render();
    for (const html of ['two', 'three', 'four', 'five']) {
      const turn = drawn()?.turn;
      await wrapper.setProps({ side: side(html) });
      await wait(900);
      await say('shown', { turn });
    }
    expect(failed()).toEqual([]);
    expect(wrapper.emitted('shown')).toHaveLength(1);
  });

  test('may only be slow: it says that it is there, and draws', async () => {
    const { wrapper, frame, say, drawn, wait, failed } = await render();
    await wrapper.setProps({ side: side('two') });
    await wait(2_000);
    await say('here');
    await wait(5_000);
    expect(failed()).toEqual(['slow']);
    await say('shown', { turn: drawn()?.turn });
    expect(wrapper.emitted('shown')).toHaveLength(2);

    // So busy that it does not even say so.
    await wrapper.setProps({ side: side('three') });
    await wait(3_000);
    expect(failed()).toEqual(['slow', 'slow', 'broken']);
    expect(frame().isVisible()).toBe(false);
    await say('shown', { turn: drawn()?.turn });
    expect(frame().isVisible()).toBe(true);
  });
});
