import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { client } from '@config/elasticsearch';
import { WORD_POOL } from '@app/services/welcome/pool';
import { resetWelcomeWords, welcomeWords } from '@app/services/welcome/words';

interface Said {
  show: string;
  before?: string;
  said: string;
  after?: string;
  rating?: string;
}
const { scenes, asked } = vi.hoisted(() => ({ scenes: new Map<number, Said[]>(), asked: { times: 0 } }));

vi.mock('@app/services/study/scenes', () => ({
  pickScenes: async (_db: unknown, requests: Array<{ key: string; wordId: number }>) => {
    asked.times += 1;
    return new Map(
      requests.map(({ key, wordId }) => [
        key,
        (scenes.get(wordId) ?? []).map(({ show, before = '', said, after = '', rating = 'SAFE' }, i) => ({
          wordTokens: [0],
          segment: {
            publicId: `${show}-${i}`,
            mediaPublicId: show,
            contentRating: rating,
            textJa: {
              content: before + said + after,
              tokens: [{ s: said, b: before.length, e: before.length + said.length }],
            },
            textEn: { content: 'english' },
            textEs: { content: 'español' },
            urls: { imageUrl: '/image', audioUrl: '/audio' },
          },
        })),
      ]),
    );
  },
}));

const db = {
  query: async (_sql: string, [ids]: [number[] | number]) =>
    Array.isArray(ids) ? ids.map((word_id, i) => ({ word_id, rank: 100 + i })) : [],
} as unknown as DataSource;
const invented = WORD_POOL.filter(({ madeUp }) => madeUp);
const [one, two, three] = invented;
if (!one || !two || !three) throw Error('Expected made-up words');

beforeEach(() => {
  resetWelcomeWords();
  scenes.clear();
  asked.times = 0;
  vi.spyOn(client, 'msearch').mockResolvedValue({ responses: [] } as never);
});
afterEach(() => vi.useRealTimers());

it('asks only words with a scene that is short and for everybody', async () => {
  scenes.set(one.id, [{ show: 'a', said: one.word, rating: 'EXPLICIT' }]);
  scenes.set(two.id, [{ show: 'a', said: two.word, after: 'あ'.repeat(60) }]);
  scenes.set(three.id, [
    { show: 'a', said: three.word, rating: 'SUGGESTIVE' },
    { show: 'b', before: 'ね、', said: three.word, after: '！' },
  ]);
  const { words } = await welcomeWords(db, 'es');
  expect(words).toHaveLength(1);
  expect(words[0]).toMatchObject({
    id: three.id,
    meaning: three.meaning.es,
    scene: { show: 'b', before: 'ね、', said: three.word, after: '！', translation: 'español' },
  });
  expect((await welcomeWords(db, 'en')).words[0]?.meaning).toBe(three.meaning.en);
});

it('offers a made-up word only where it can take the place of the real one', async () => {
  scenes.set(one.id, [{ show: 'a', said: one.word }]);
  scenes.set(two.id, [{ show: 'b', said: `${two.word}した` }]);
  scenes.set(three.id, [{ show: 'c', before: three.word, said: three.word }]);
  const { words } = await welcomeWords(db, 'en');
  expect(words.map(({ id, madeUp }) => [id, madeUp])).toEqual([
    [one.id, one.madeUp],
    [two.id, undefined],
    [three.id, undefined],
  ]);
});

it('does not take every scene from the same show', async () => {
  for (const { id, word } of [one, two])
    scenes.set(id, [
      { show: 'a', said: word },
      { show: `other ${id}`, said: word },
    ]);
  const { words } = await welcomeWords(db, 'en');
  expect(new Set(words.map(({ scene }) => scene.show)).size).toBe(2);
});

it('keeps what it found, renews it behind the scenes and never keeps nothing', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  expect((await welcomeWords(db, 'en')).words).toEqual([]);
  scenes.set(one.id, [{ show: 'a', said: one.word }]);
  expect((await welcomeWords(db, 'en')).words).toHaveLength(1);
  const { times } = asked;
  await welcomeWords(db, 'en');
  expect(asked.times).toBe(times);

  scenes.set(two.id, [{ show: 'b', said: two.word }]);
  vi.setSystemTime(Date.now() + 7 * 60 * 60_000);
  expect((await welcomeWords(db, 'en')).words).toHaveLength(1);
  await vi.waitFor(async () => expect((await welcomeWords(db, 'en')).words).toHaveLength(2));
});
