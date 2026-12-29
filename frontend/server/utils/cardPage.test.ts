// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "enableJavaScriptEvaluation": true, "suppressInsecureJavaScriptEnvironmentWarning": true } }
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

/** The script of the page that draws community cards (`cards/page/card.js`), with a site around it that takes notes. */
const said: Array<Record<string, unknown>> = [];
/** How many times it said that somebody is doing something on the card. */
let touches = 0;
const site = {
  postMessage(message: Record<string, unknown>) {
    if (message.type === 'touch') touches += 1;
    else said.push(message);
  },
};
/** What it said last of one kind, without the mark every message carries. */
const last = (type: string) => {
  const message = said.findLast((each) => each.type === type);
  if (!message) return;
  const { nadeshikoCard, ...rest } = message;
  expect(nadeshikoCard).toBe(true);
  return rest;
};
const tell = (data: unknown, source: unknown = site) =>
  window.dispatchEvent(Object.assign(new Event('message'), { data, source }));

let turn = 0;
/** Shows a side and waits until the page says it is there. What is said from then on is left in `said`. */
async function show(
  html: string,
  back = false,
  more: { isOwn?: boolean; keys?: string[]; still?: boolean; mouse?: boolean } = {},
) {
  turn += 1;
  tell({ type: 'show', turn, html, bodyClass: 'card card1', night: true, phone: false, back, ...more });
  await vi.waitFor(() => expect(last('shown')).toEqual({ type: 'shown', turn }));
  said.length = 0;
}
const find = (selector: string) => document.querySelector(selector) as HTMLElement;
const press = (key: string, options: KeyboardEventInit = {}, on: EventTarget = document.body) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true, ...options });
  on.dispatchEvent(event);
  return event;
};
const point = (type: string, x: number, y = 100, on: EventTarget = document.body, more: PointerEventInit = {}) =>
  on.dispatchEvent(
    new PointerEvent(type, {
      pointerId: 1,
      isPrimary: true,
      pointerType: 'touch',
      clientX: x,
      clientY: y,
      bubbles: true,
      composed: true,
      ...more,
    }),
  );

/** What stands over the middle of the card. */
let covering = 'none';
beforeAll(() => {
  document.body.innerHTML = '<div id="qa"></div>';
  Object.defineProperty(window, 'parent', { value: site, configurable: true });
  document.elementsFromPoint = () => [...document.querySelectorAll(covering)];
  for (const name of ['card.js', 'occlusion.js']) new Function(readFileSync(`cards/page/${name}`, 'utf8'))();
  document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }));
});
afterAll(() => void vi.restoreAllMocks());
beforeEach(() => {
  said.length = 0;
  covering = 'none';
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ height: 100, top: 0 } as DOMRect);
});

describe('drawing', () => {
  test('puts the side in place, dressed as Anki dresses it', async () => {
    await show('<style>.a{}</style><p class="a">食べる</p>');
    expect(find('#qa .a').textContent).toBe('食べる');
    expect(document.body.className).toBe('card card1');
    expect([...document.documentElement.classList]).toEqual(['night-mode']);
    expect(find('#qa').style.opacity).toBe('1');
  });

  test('says which card it was, also of those that the site has left behind', async () => {
    const early = turn + 1;
    tell({ type: 'show', turn: early, html: '<p>1</p>', bodyClass: 'card', night: false, phone: true, back: false });
    turn = early;
    const shown = vi.spyOn(site, 'postMessage');
    await show('<p>2</p>');
    expect(shown.mock.calls.flatMap(([{ type, turn: which }]) => (type === 'shown' ? [which] : []))).toEqual([
      early,
      turn,
    ]);
    expect(find('#qa').textContent).toBe('2');
    shown.mockRestore();
  });

  test('says how much room it has, once it has any', async () => {
    const words = vi.spyOn(site, 'postMessage');
    const sizes = () => words.mock.calls.flatMap(([{ type, width }]) => (type === 'size' ? [width] : []));
    const room = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(0);
    window.dispatchEvent(new Event('resize'));
    await new Promise(requestAnimationFrame);
    expect(sizes()).toEqual([]);
    room.mockReturnValue(169);
    await vi.waitFor(() => expect(sizes()).toEqual([169]));
    await show('<p>1</p>');
    expect(sizes()).toEqual([169, 169]);
    room.mockRestore();
    words.mockRestore();
  });

  test('answers that it is still there, and says when it is not', () => {
    const words = vi.spyOn(site, 'postMessage');
    const heard = () => words.mock.calls.map(([message]) => [message.type, message.name]);
    tell({ type: 'here' });
    expect(heard()).toEqual([['here', undefined]]);
    tell({ type: 'storage', entries: [], name: 'the third' });
    // Kept by the browser to come back to.
    window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    expect(heard()).toHaveLength(1);
    window.dispatchEvent(new Event('pagehide'));
    expect(heard().at(-1)).toEqual(['left', 'the third']);
    words.mockRestore();
  });

  test('says so when a template that was drawn gives up and wipes the page, and leaves the reader’s own alone', async () => {
    const giveUp = async () => {
      document.body.replaceChildren('Failed to render card.');
      await new Promise((resolve) => setTimeout(resolve));
      document.body.innerHTML = '<div id="qa"></div>';
    };
    await show('<p>1</p>');
    await giveUp();
    expect(last('failed')).toEqual({ type: 'failed', turn });
    await show('<p>1</p>', false, { isOwn: true });
    await giveUp();
    expect(last('failed')).toBeUndefined();
  });

  test('lets a script write where it is, and nothing wipe the page', async () => {
    await show(`<i>1</i><script>document.write('<i>2</i>', '<i>3</i>')</script><i>4</i>`);
    document.open();
    document.write('gone');
    document.close();
    expect([...document.querySelectorAll('#qa i')].map((node) => node.textContent)).toEqual(['1', '2', '3', '4']);
  });

  test('runs its scripts in order, and then what they left for Anki to call', async () => {
    const note = (text: string) =>
      `(window.notes ??= []).push('${text} ' + document.getElementById('qa').style.opacity);`;
    await show(
      `<script>${note('first')} onUpdateHook.push(() => { ${note('update')} });</script>` +
        `<script>${note('second')} onShownHook.push(() => { ${note('shown')} });</script>`,
    );
    const page = window as unknown as { notes: string[] };
    await vi.waitFor(() => expect(page.notes).toEqual(['first 0', 'second 0', 'update 0', 'shown 1']));
    // The next card starts without them.
    await show('<p>食べる</p>');
    expect(page.notes).toHaveLength(4);
  });

  test('says when the template broke the page', async () => {
    find('#qa').remove();
    tell({ type: 'show', turn: ++turn, html: '<p>1</p>', bodyClass: '', night: false, phone: false, back: false });
    await vi.waitFor(() => expect(last('failed')).toEqual({ type: 'failed', turn }));
    document.body.innerHTML = '<div id="qa"></div>';
  });

  test('goes to where the answer begins, once the pictures above it are in', async () => {
    const isIn = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false);
    await show('<div><img src="late.png"><hr id="answer"><p>to eat</p></div>', true);
    const [box, answer] = [find('#qa div'), find('#answer')];
    vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: unknown) {
      return { height: 100, top: this === answer ? 640 : this === box ? 40 : 0 } as DOMRect;
    });
    expect(box.scrollTop).toBe(0);
    find('#qa img').dispatchEvent(new Event('load'));
    await vi.waitFor(() => expect(box.scrollTop).toBe(600));
    isIn.mockRestore();
  });

  test('waits for a template of ours to have something to see, but not for a card of the reader', async () => {
    vi.mocked(Element.prototype.getBoundingClientRect).mockReturnValue({ height: 0, top: 0 } as DOMRect);
    const side = { type: 'show', html: '', bodyClass: '', night: false, phone: false, back: false };
    tell({ ...side, turn: ++turn });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(said).toEqual([]);
    tell({ ...side, turn: ++turn, isOwn: true });
    // The one before it, which the site has left behind, may say so later.
    await vi.waitFor(() => expect(said).toContainEqual({ nadeshikoCard: true, type: 'shown', turn }));
  });

  test('takes orders from the site around it and from nobody else', async () => {
    await show('<p>ours</p>');
    tell(
      { type: 'show', turn: 99, html: '<p>theirs</p>', bodyClass: '', night: false, phone: false, back: false },
      window,
    );
    tell({ type: 'toString' });
    tell(null);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(find('#qa').textContent).toBe('ours');
  });
});

describe('a card that covers parts of a picture', () => {
  /** What is on the canvas: the colour of each shape, and where it is in one of 800 by 400. */
  let painted: string[] = [];
  let at = '';
  const context = {
    save() {},
    restore() {},
    rotate() {},
    scale() {},
    beginPath() {},
    closePath() {},
    lineTo() {},
    ellipse() {},
    stroke() {},
    fillText() {},
    measureText: () => ({ width: 60, actualBoundingBoxAscent: 20, actualBoundingBoxDescent: 0 }),
    clearRect: () => void (painted = []),
    translate: (x: number, y: number) => void (at = `${x},${y}`),
    rect: (_x: number, _y: number, width: number, height: number) => void (at += ` ${width}x${height}`),
    fill: () => void painted.push(`${context.fillStyle} ${at}`),
    fillRect: () => void painted.push(`text ${at}`),
    fillStyle: '',
  };
  const shape = (kind: string, name: string, place: string) =>
    `<div class="${kind}" data-shape="${name}" ${place}></div>`;
  const rect = 'data-left=".5" data-top=".25" data-width=".1" data-height=".2"';
  const card = (shapes: string) =>
    `<div>${shapes}</div><div id="image-occlusion-container"><img src="map.png"><canvas id="image-occlusion-canvas"></canvas></div>` +
    '<button id="toggle">Toggle Masks</button><script>anki.imageOcclusion.setup();</script>';

  let loaded = true;
  beforeEach(() => {
    loaded = true;
    const picture = HTMLImageElement.prototype;
    vi.spyOn(picture, 'complete', 'get').mockImplementation(() => loaded);
    vi.spyOn(picture, 'naturalWidth', 'get').mockReturnValue(800);
    vi.spyOn(picture, 'naturalHeight', 'get').mockReturnValue(400);
    vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLCanvasElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  });

  test('does not show it bare', async () => {
    loaded = false;
    await show(card(shape('cloze', 'rect', rect)), false, { isOwn: true });
    expect(find('img').style.visibility).toBe('hidden');
    find('img').dispatchEvent(new Event('load'));
    await vi.waitFor(() => expect(find('img').style.visibility).toBe(''));
    expect(painted).toEqual(['#ff8e8e 400,100 80x80']);
  });

  test('covers the others too if they are to be guessed as well, and rims the one just asked', async () => {
    const other = shape('cloze-inactive', 'rect', 'data-left="0" data-top="0" data-width="1" data-height="1"');
    await show(card(shape('cloze-highlight', 'rect', rect) + other), true, { isOwn: true });
    await vi.waitFor(() => expect(painted).toEqual(['#ff8e8e00 400,100 80x80']));
    expect(find('#toggle').style.display).toBe('none');
    await show(
      card(shape('cloze-highlight', 'rect', rect) + other.replace('data-shape', 'data-occludeinactive="1" data-shape')),
      true,
      true,
    );
    await vi.waitFor(() => expect(painted).toEqual(['#ffeba2 0,0 800x400', '#ff8e8e00 400,100 80x80']));
  });

  test('takes the masks off and puts them on again, and leaves the texts', async () => {
    const text = shape('cloze', 'text', 'data-left=".1" data-top=".1" data-text="Heart"');
    await show(card(shape('cloze', 'rect', `${rect} data-occludeinactive="1"`) + text), true, { isOwn: true });
    const all = ['#ff8e8e 400,100 80x80', 'text 80,40'];
    await vi.waitFor(() => expect(painted).toEqual(all));
    find('#toggle').click();
    expect(painted).toEqual(['text 80,40']);
    press('M', { shiftKey: true });
    expect(painted).toEqual(all);
    expect(said).toEqual([]);
  });
});

describe('what a template keeps', () => {
  test('is one memory under both names, which the site is given a copy of', async () => {
    tell({ type: 'storage', entries: [['theme', 'dark']] });
    expect(window.localStorage.getItem('theme')).toBe('dark');
    window.sessionStorage.setItem('size', '3');
    window.localStorage.removeItem('theme');
    expect([window.localStorage.length, window.localStorage.key(0), window.localStorage.getItem('size')]).toEqual([
      1,
      'size',
      '3',
    ]);
    await vi.waitFor(() => expect(last('storage')).toEqual({ type: 'storage', entries: [['size', '3']] }));
  });

  test('is not passed on when it is too much', async () => {
    window.localStorage.setItem('size', 'x'.repeat(64_000));
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(last('storage')).toBeUndefined();
    window.localStorage.clear();
  });
});

describe('what the reader does on the card', () => {
  test('a tap says so, except on something that can be pressed', async () => {
    await show('<p>text</p><button>more</button><div class="tappable"><i>line</i></div>');
    for (const selector of ['button', 'i']) find(selector).click();
    expect(said).toEqual([]);
    find('p').click();
    expect(last('tap')).toEqual({ type: 'tap' });
  });

  test('a sound button asks for its sound, and nothing else of Anki does anything', async () => {
    const { pycmd } = window as unknown as { pycmd: (command: string) => boolean };
    pycmd('play:a:1');
    expect(last('play')).toEqual({ type: 'play', side: 'a', index: 1 });
    said.length = 0;
    pycmd('edit');
    expect(said).toEqual([]);
    pycmd('ans');
    expect(last('tap')).toEqual({ type: 'tap' });
  });

  test('a link is for the site to open, if it is a web address', async () => {
    await show('<a id="web" href="https://jisho.org/search/a">a</a><a id="odd" href="mailto:a@example.org">b</a>');
    for (const id of ['web', 'odd']) {
      const click = new MouseEvent('click', { bubbles: true, cancelable: true, composed: true });
      find(`#${id}`).dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
    }
    expect(said).toEqual([{ nadeshikoCard: true, type: 'link', url: 'https://jisho.org/search/a' }]);
  });

  test('a link that is code runs, unless the card has stopped it', async () => {
    const code = "javascript:document.title += '見'";
    document.title = '';
    await show(`<a id="a" href="${code}">a</a><a id="b" href="${code}">b</a>`);
    find('#b').addEventListener('click', (event) => event.preventDefault());
    find('#a').click();
    find('#b').click();
    expect(document.title).toBe('見');
    expect(said).toEqual([]);
  });

  test('the keys of a review go to the site, and the rest stay with the template', async () => {
    await show('<input /><button>x</button>');
    expect(press(' ').defaultPrevented).toBe(true);
    expect(last('key')).toMatchObject({ key: ' ', ctrlKey: false, repeat: false });
    press('z', { ctrlKey: true });
    expect(last('key')).toMatchObject({ key: 'z', ctrlKey: true });
    said.length = 0;
    press('p');
    press('c', { ctrlKey: true });
    press('ArrowLeft', { shiftKey: true });
    press('3', {}, find('input'));
    press('Enter', {}, find('button'));
    expect(said).toEqual([]);
  });

  test('those of a word of the study area are the ones the reader has, and any other card has the usual few', async () => {
    const pressed = [' ', 's', 'E', 'k', '-', 'u', 'x', 'F2'];
    const taken = () => pressed.filter((key) => press(key).defaultPrevented);
    await show('<p>theirs</p>', false, { isOwn: true });
    expect(taken()).toEqual([' ', 'u']);
    await show('<p>ours</p>', false, { keys: [' ', 's', 'e', '-', 'x', 'f2'] });
    expect(taken()).toEqual([' ', 's', 'E', '-', 'x', 'F2']);
    // Nothing of it stays for the next card.
    await show('<p>theirs</p>', false, { isOwn: true });
    expect(taken()).toEqual([' ', 'u']);
  });

  test('while the template has a window open, the keys are for it', async () => {
    await show('<div id="settings" style="position: fixed">Settings</div>');
    covering = '#settings';
    press('Escape');
    expect(said).toEqual([]);
  });

  test('a picture behind the card is no window', async () => {
    covering = '#behind';
    await show('<div id="behind" style="position: fixed; inset: 0; z-index: -1"></div><p>text</p>');
    press('Escape');
    expect(last('key')).toMatchObject({ key: 'Escape' });
  });
});

test('the site is told that somebody is there, though not of each turn of a wheel', async () => {
  await show('<p>to eat</p>', true);
  touches = 0;
  const clock = vi.spyOn(performance, 'now');
  const doing = (type: string, at: number) => {
    clock.mockReturnValue(1_000_000 + at);
    find('#qa p').dispatchEvent(new Event(type, { bubbles: true }));
    return touches;
  };
  expect([doing('wheel', 0), doing('wheel', 100), doing('wheel', 499)]).toEqual([1, 1, 1]);
  expect([doing('touchmove', 500), doing('mousemove', 2_000), doing('pointerdown', 2_000)]).toEqual([2, 2, 3]);
  expect(said).toEqual([]);
  clock.mockRestore();
});

describe('a finger on the card', () => {
  test('a tap needs no click, which Safari does not send, and one that comes after it does nothing', async () => {
    await show('<p>text</p>');
    point('pointerdown', 100);
    point('pointerup', 103);
    expect(said).toEqual([{ nadeshikoCard: true, type: 'tap' }]);
    find('p').click();
    expect(said).toHaveLength(1);
  });

  test('swiping the answer says which side it would go to, and then answers', async () => {
    await show('<p>text</p>', true);
    point('pointerdown', 100);
    point('pointermove', 150);
    expect(document.body.style.transform).toContain('translateX(50px)');
    point('pointermove', 200);
    expect(last('swipe')).toEqual({ type: 'swipe', side: 'right' });
    point('pointerup', 200);
    expect(last('answer')).toEqual({ type: 'answer', side: 'right' });
    expect(last('swipe')).toEqual({ type: 'swipe', side: null });
    expect(document.body.style.transform).toBe('');
  });

  test('the browser does not take the finger from a swipe, and scrolls with any other', async () => {
    await show('<p>text</p>', true);
    const scrolls = () => document.body.dispatchEvent(new Event('touchmove', { bubbles: true, cancelable: true }));
    point('pointerdown', 100);
    expect(scrolls()).toBe(true);
    point('pointermove', 120);
    expect(scrolls()).toBe(false);
    point('pointerup', 120);
    expect(scrolls()).toBe(true);
  });

  test('a short swipe, scrolling, and the front of the card answer nothing', async () => {
    await show('<p>text</p>', true);
    point('pointerdown', 100);
    point('pointermove', 150);
    point('pointerup', 150);
    point('pointerdown', 100, 100);
    point('pointermove', 120, 200);
    point('pointerup', 220, 200);
    await show('<p>text</p>');
    point('pointerdown', 100);
    point('pointermove', 220);
    point('pointerup', 220);
    expect(said.filter((message) => message.type === 'answer' || message.type === 'tap')).toEqual([]);
  });

  test('the mouse drags the card only for whoever wants that, whatever a finger does', async () => {
    document.documentElement.setPointerCapture = vi.fn();
    const drag = (more: PointerEventInit = {}) => {
      const mouse = { pointerType: 'mouse', buttons: 1, ...more };
      point('pointerdown', 100, 100, document.body, mouse);
      point('pointermove', 220, 100, document.body, mouse);
      point('pointerup', 220, 100, document.body, mouse);
    };
    await show('<p>text</p>', true);
    drag();
    expect(said).toEqual([]);
    await show('<p>text</p>', true, { still: true, mouse: true });
    drag({ button: 2, buttons: 2 });
    // Let go outside the frame, where nothing said so.
    drag({ buttons: 0 });
    expect(said).toEqual([]);
    drag();
    expect(last('answer')).toEqual({ type: 'answer', side: 'right' });
  });

  test('nor does any swipe for whoever turned that off, and a tap goes on showing the answer', async () => {
    await show('<p>text</p>', true, { still: true });
    point('pointerdown', 100);
    point('pointermove', 220);
    expect(document.body.style.transform).toBe('');
    point('pointerup', 220);
    expect(said).toEqual([]);
    await show('<p>text</p>', false, { still: true });
    point('pointerdown', 100);
    point('pointerup', 103);
    expect(said).toEqual([{ nadeshikoCard: true, type: 'tap' }]);
  });
});
