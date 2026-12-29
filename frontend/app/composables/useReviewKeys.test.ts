// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import type { ChangedKeys } from '~/utils/studyKeys';
import { type ReviewKeyActions, useReviewKeys } from './useReviewKeys';

const isAnyModalOpen = ref(false);
const openDropdownId = ref<string | null>(null);
const isTokenTooltipOpen = ref(false);
vi.stubGlobal('useModalState', () => ({ isAnyModalOpen }));
vi.stubGlobal('useDropdownState', () => ({
  openDropdownId,
  isTokenTooltipOpen,
  dismissTokenTooltips: () => {
    isTokenTooltipOpen.value = false;
  },
}));

let done: string[];
let revealed: boolean;
let buttons: 2 | 4;
let active: boolean;
let keys: ChangedKeys;
let page: ReturnType<typeof mount>;
let open: () => ReturnType<typeof mount>;

beforeEach(() => {
  done = [];
  revealed = false;
  buttons = 2;
  active = true;
  keys = {};
  isAnyModalOpen.value = false;
  openDropdownId.value = null;
  isTokenTooltipOpen.value = false;
  const say = (name: string) => () => void done.push(name);
  const actions: ReviewKeyActions = {
    reveal: say('reveal'),
    answer: (rating) => void done.push(`answer ${rating}`),
    undo: say('undo'),
    replay: say('replay'),
    scene: say('scene'),
    context: say('context'),
    edit: say('edit'),
    later: say('later'),
    word: say('word'),
    known: say('known'),
    suspend: say('suspend'),
    exit: say('exit'),
    help: say('help'),
  };
  open = () =>
    mount(
      {
        setup: () =>
          useReviewKeys(
            { active: () => active, revealed: () => revealed, buttons: () => buttons, keys: () => keys },
            actions,
          ),
        template: '<div><button id="b">b</button><input id="i" /></div>',
      },
      { attachTo: document.body },
    );
  page = open();
});
afterEach(() => page.unmount());

function press(key: string, options: KeyboardEventInit = {}, on: EventTarget = document.body) {
  on.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }));
}

describe('answering', () => {
  test('Space shows the answer and then says it was known', () => {
    press(' ');
    revealed = true;
    press(' ');
    expect(done).toEqual(['reveal', 'answer 3']);
  });

  test('numbers follow the buttons on screen', () => {
    revealed = true;
    for (const key of ['1', '2', '3', '4']) press(key);
    expect(done).toEqual(['answer 1', 'answer 3', 'answer 3']);
    done = [];
    buttons = 4;
    for (const key of ['1', '2', '3', '4']) press(key);
    expect(done).toEqual(['answer 1', 'answer 2', 'answer 3', 'answer 4']);
  });

  test('the arrows answer as the swipes do, and only once while held down', () => {
    revealed = true;
    press('ArrowLeft');
    press('ArrowRight');
    press('ArrowRight', { repeat: true });
    expect(done).toEqual(['answer 1', 'answer 3']);
  });

  test('a key held down does nothing to the card that comes next', () => {
    for (const key of ['-', ' ']) {
      press(key);
      press(key, { repeat: true });
    }
    expect(done).toEqual(['later', 'reveal']);
  });

  test('before the answer shows, a number does nothing', () => {
    press('1');
    expect(done).toEqual([]);
    press('Enter');
    expect(done).toEqual(['reveal']);
  });

  test('answering closes the word card that was open', () => {
    revealed = true;
    isTokenTooltipOpen.value = true;
    press('2');
    expect(isTokenTooltipOpen.value).toBe(false);
  });
});

test('each letter does its thing', () => {
  for (const key of ['u', 'R', 'w', 's', 'c', 'e', 'k', '?']) press(key);
  press('z', { ctrlKey: true });
  press('z', { metaKey: true });
  expect(done).toEqual(['undo', 'replay', 'word', 'scene', 'context', 'edit', 'known', 'help', 'undo', 'undo']);
});

describe('the keys that the reader changed', () => {
  test('do what they were given, and what they did before is nobody’s', () => {
    keys = { undo: 'x', suspend: 'p', scene: '' };
    for (const key of ['X', 'p', 'u', 's']) press(key);
    expect(done).toEqual(['undo', 'suspend']);
    // The one that every program has is always there.
    press('z', { ctrlKey: true });
    expect(done).toEqual(['undo', 'suspend', 'undo']);
  });

  test('show the answer and give it', () => {
    keys = { reveal: 'enter', again: 'j', good: ' ' };
    press('Enter');
    revealed = true;
    for (const key of [' ', 'j', '1', '3']) press(key);
    expect(done).toEqual(['reveal', 'answer 3', 'answer 1']);
  });

  test('take the place of the arrows too', () => {
    keys = { later: 'arrowright' };
    revealed = true;
    press('ArrowRight');
    press('ArrowLeft');
    expect(done).toEqual(['later', 'answer 1']);
  });
});

describe('it stays out of the way', () => {
  test('of whoever is typing', () => {
    const input = document.querySelector('#i') as HTMLElement;
    press('u', {}, input);
    press('u');
    expect(done).toEqual(['undo']);
  });

  test('of a button with the focus, which Space presses by itself', () => {
    const button = document.querySelector('#b') as HTMLElement;
    press(' ', {}, button);
    press('u', {}, button);
    expect(done).toEqual(['undo']);
  });

  test('though not of one left with the focus by a click, until the reader moves with Tab', () => {
    const button = document.querySelector('#b') as HTMLElement;
    revealed = true;
    button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    // Typing in the dialog it opened, and moving in it, are not going back to the button.
    isAnyModalOpen.value = true;
    press('Tab');
    isAnyModalOpen.value = false;
    press(' ', {}, button);
    expect(done).toEqual(['answer 3']);
    press('Tab', {}, button);
    press(' ', {}, button);
    expect(done).toEqual(['answer 3']);
  });

  test('nor of the link that led to the page, which still has the focus', () => {
    page.unmount();
    const link = document.body.appendChild(document.createElement('a'));
    link.href = '#';
    link.focus();
    page = open();
    press(' ', {}, link);
    expect(done).toEqual(['reveal']);
    press('Tab', {}, link);
    press(' ', {}, link);
    expect(done).toEqual(['reveal']);
    link.remove();
  });

  test('of the browser’s own shortcuts', () => {
    press('r', { ctrlKey: true });
    press('e', { altKey: true });
    press('r');
    expect(done).toEqual(['replay']);
  });

  test('of an open dialog or menu', () => {
    isAnyModalOpen.value = true;
    press('u');
    press('Escape');
    isAnyModalOpen.value = false;
    openDropdownId.value = 'nd-more';
    press('Escape');
    openDropdownId.value = null;
    press('Escape');
    expect(done).toEqual(['exit']);
  });

  test('Escape closes an open word card before it leaves the page', () => {
    isTokenTooltipOpen.value = true;
    press('Escape');
    isTokenTooltipOpen.value = false;
    press('Escape');
    expect(done).toEqual(['exit']);
  });

  test('with no card on screen, only leaving and undoing work', () => {
    active = false;
    press(' ');
    press('s');
    press('u');
    press('z', { ctrlKey: true });
    press('Escape');
    expect(done).toEqual(['undo', 'undo', 'exit']);
  });
});
