// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useStudyView } from './useStudyView';

const USUAL = { width: 'normal', compact: false };
/** A page that uses it, and what it has. */
function open() {
  let view!: ReturnType<typeof useStudyView>;
  mount({ setup: () => void (view = useStudyView()), template: '<p />' });
  return { view, has: () => ({ width: view.width.value, compact: view.compact.value }) };
}

beforeEach(() => localStorage.clear());
afterEach(() => void vi.restoreAllMocks());

test('starts as always, and keeps what this device chose', () => {
  const settings = open();
  const review = open();
  expect(settings.has()).toEqual(USUAL);
  settings.view.width.value = 'wide';
  settings.view.compact.value = true;
  const chosen = { width: 'wide', compact: true };
  expect([settings.has(), review.has()]).toEqual([chosen, chosen]);
  useState('nd-study-view').value = USUAL;
  expect(open().has()).toEqual(chosen);
});

test.each([['{"width":"huge","compact":"yes"}'], ['{"wid'], ['null']])(
  'a storage with %s is as good as empty',
  (kept) => {
    localStorage.setItem('nd-study-view', kept);
    expect(open().has()).toEqual(USUAL);
  },
);

test('without a storage it lasts as long as the page', () => {
  const { view, has } = open();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('full');
  });
  view.compact.value = true;
  expect(has()).toEqual({ ...USUAL, compact: true });
});
