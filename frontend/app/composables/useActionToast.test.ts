import { expect, test, vi } from 'vitest';

const { success, dismiss } = vi.hoisted(() => ({ success: vi.fn(() => 5), dismiss: vi.fn() }));
vi.mock('vue-toastification', () => ({
  POSITION: { BOTTOM_CENTER: 'bottom-center' },
  useToast: () => ({ success, dismiss }),
}));
vi.mock('~/components/common/ActionToast.vue', () => ({ default: {} }));

import { useActionToast } from './useActionToast';

test('what it offers is done once it has gone', () => {
  const run = vi.fn(() => expect(dismiss).toHaveBeenCalledWith(5));
  useActionToast()('Bocchi removed', 'Undo', run);
  const [[{ props, listeners }, options]] = success.mock.calls as unknown as [
    [{ props: object; listeners: { action: () => void } }, object],
  ];
  expect(props).toEqual({ message: 'Bocchi removed', action: 'Undo' });
  // A press that misses the button does not take away what it offers.
  expect(options).toMatchObject({ closeOnClick: false, timeout: 6_000 });
  listeners.action();
  expect(run).toHaveBeenCalledOnce();
});

test('it can stay longer, and be taken away before', () => {
  success.mockClear();
  dismiss.mockClear();
  const forget = useActionToast()('500 cards paused', 'Undo', vi.fn(), 12_000);
  expect(success).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ timeout: 12_000 }));
  expect(dismiss).not.toHaveBeenCalled();
  forget();
  expect(dismiss).toHaveBeenCalledExactlyOnceWith(5);
});

test('with nothing to offer it goes sooner, or with a press', () => {
  success.mockClear();
  useActionToast()('Bocchi is done for today');
  expect(success).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ closeOnClick: true, timeout: 3_000 }),
  );
});
