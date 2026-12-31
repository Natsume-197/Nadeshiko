import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import { studyCard } from '../../test/study-fixtures';

vi.stubGlobal('useI18n', () => ({ locale: ref('en') }));
const user = { userId: '7' };
vi.stubGlobal('userStore', () => user);
vi.stubGlobal('useRuntimeConfig', () => ({ public: {} }));
const pictures: string[] = [];
vi.stubGlobal(
  'Image',
  class {
    set src(url: string) {
      pictures.push(url);
    }
  },
);

import { useCardDetails } from './useCardDetails';

const KEY = '1:たべる:reading';
let asked: string[];
let broken: boolean;
beforeEach(() => {
  asked = [];
  broken = false;
  pictures.length = 0;
  user.userId = '7';
  vi.stubGlobal('$fetch', async (path: string, { query }: { query: { key: string; character?: string } }) => {
    asked.push(query.key ?? decodeURIComponent(path.split('/').at(-1) ?? ''));
    if (broken) throw new Error('no connection');
    return { card: studyCard(query.key), standing: 'young' };
  });
});
const cardsAsked = () => asked.filter((what) => what === KEY).length;

describe('the cards for their window', () => {
  test('are read once, with their picture on its way', async () => {
    const { read, peek, warm } = useCardDetails(ref(0));
    expect(peek(KEY)).toBeNull();
    warm(KEY);
    const card = await read(KEY);
    expect(card.detail?.standing).toBe('young');
    expect(peek(KEY)).toBe(card);
    expect(cardsAsked()).toBe(1);
    expect(pictures).toHaveLength(1);
  });

  test('are read again after a change, a while, or for somebody else', async () => {
    const changes = ref(0);
    const { read, peek } = useCardDetails(changes);
    await read(KEY);
    changes.value++;
    expect(peek(KEY)).toBeNull();
    await read(KEY);
    expect(cardsAsked()).toBe(2);

    vi.useFakeTimers({ now: Date.now() + 2 * 60_000, toFake: ['Date'] });
    expect(peek(KEY)).toBeNull();
    await read(KEY);
    vi.useRealTimers();
    expect(cardsAsked()).toBe(3);

    user.userId = '8';
    expect(peek(KEY)).toBeNull();
  });

  test('are asked for again when they could not be read', async () => {
    const { read, warm } = useCardDetails(ref(0));
    broken = true;
    warm(KEY);
    await expect(read(KEY)).rejects.toThrow('no connection');
    broken = false;
    expect((await read(KEY)).detail?.standing).toBe('young');
    expect(cardsAsked()).toBe(2);
  });
});
