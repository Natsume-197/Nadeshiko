// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import type { DictionaryMessage } from 'nanahoshi-reader-app';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));
vi.stubGlobal('useFormat', () => ({ formatNumber: (n: number) => new Intl.NumberFormat('es').format(n) }));
import { useReaderSettings } from './useReaderSettings';

const tell = vi.fn<(message: DictionaryMessage) => void>();
function start() {
  let settings!: ReturnType<typeof useReaderSettings>;
  mount({ template: '<i />', setup: () => void (settings = useReaderSettings(tell)) });
  return settings;
}
/** What the reader was told last: the value of each one. */
const told = () => {
  const message = tell.mock.lastCall?.[0];
  return message?.type === 'reader:settings' ? message.settings.map(({ id, value }) => [id, value]) : [];
};

beforeEach(() => {
  localStorage.clear();
  tell.mockClear();
});

describe('our settings in the book reader', () => {
  it('are there from the beginning, and change nothing until somebody wants it', () => {
    const { sounds, common } = start();
    expect(tell.mock.calls).toEqual([
      [
        {
          type: 'reader:settings',
          settings: [
            { id: 'sounds', about: 'word', name: 'reader.settings.sounds', value: false },
            {
              id: 'common',
              about: 'colors',
              name: 'reader.settings.common',
              value: '0',
              choices: [
                { value: '0', name: 'reader.settings.all' },
                { value: '10000', name: '10.000' },
                { value: '5000', name: '5000' },
              ],
            },
          ],
        },
      ],
    ]);
    expect([sounds.value, common.value]).toEqual([false, 0]);
  });

  it('are changed from the reader, that is told of it, and stay for the next book', async () => {
    const { sounds, common, change } = start();
    change('sounds', true);
    change('common', '5000');
    await nextTick();
    expect([sounds.value, common.value]).toEqual([true, 5000]);
    expect(told()).toEqual([
      ['sounds', true],
      ['common', '5000'],
    ]);
    tell.mockClear();
    start();
    expect(told()).toEqual([
      ['sounds', true],
      ['common', '5000'],
    ]);
  });

  it('do not take a number that is not one of them', async () => {
    const { common, change } = start();
    change('common', 'many');
    change('another', true);
    await nextTick();
    expect(common.value).toBe(0);
  });
});
