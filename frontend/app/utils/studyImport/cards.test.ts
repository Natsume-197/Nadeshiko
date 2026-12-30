import type { ImportedCard, ImportedReview } from '@brigadasos/nadeshiko-shared/studyImport';
import { describe, expect, test, vi } from 'vitest';
import { chunkOf, dictionaryNumber, finish, type ReadCards, textOf } from './cards';

const answers = (count: number): ImportedReview[] =>
  Array.from({ length: count }, (_, index) => [Date.UTC(2026, 0, 1) + index, 3, 0, 1]);
const cards = (count: number, extra: Partial<ImportedCard> = {}): ImportedCard[] =>
  Array.from({ length: count }, (_, index) => ({ word: `語${index}`, state: 'new', ...extra }));

test('texts lose what cannot be stored and never end in half a letter', () => {
  expect(textOf('  食\0べる ', 80)).toBe('食べる');
  expect(textOf('𠮟る', 1)).toBeUndefined();
  expect(textOf('叱𠮟', 2)).toBe('叱');
  expect(textOf('   ', 80)).toBeUndefined();
  expect(textOf(12, 80)).toBeUndefined();
});

test('only numbers of dictionary words', () => {
  expect(dictionaryNumber(1_358_280)).toBe(1_358_280);
  expect(dictionaryNumber(5_741_000)).toBeUndefined();
  expect(dictionaryNumber('1358280')).toBeUndefined();
});

describe('all that was read', () => {
  test('is nothing', () => {
    expect(() => finish([], {})).toThrow(expect.objectContaining({ problem: 'empty' }));
  });

  test('is too much for one time: the words with a history go first', () => {
    const read = finish([...cards(50_000), { word: '猫', state: 'review', reviews: answers(3) }], {});
    expect(read.cards).toHaveLength(50_000);
    expect(read.cards[0]?.word).toBe('猫');
    expect(read.left).toEqual({ tooMany: 1 });
  });
});

describe('the requests that send the cards', () => {
  const sent = async (all: ImportedCard[], noteOf?: ReadCards['noteOf']) => {
    const chunks: Array<{ from: number; cards: ImportedCard[]; size: number }> = [];
    for (let from = 0; from < all.length; ) {
      const { count, body } = await chunkOf({ cards: all, noteOf }, from);
      const request = JSON.parse(body);
      expect(request.cards).toHaveLength(count);
      chunks.push({ ...request, size: body.length });
      from += count;
    }
    return chunks;
  };

  test('have 500 cards each and leave none out', async () => {
    const all = cards(1_201);
    const chunks = await sent(all);
    expect(chunks.map((chunk) => [chunk.from, chunk.cards.length])).toEqual([
      [0, 500],
      [500, 500],
      [1_000, 201],
    ]);
    expect(chunks.flatMap((chunk) => chunk.cards)).toEqual(all);
  });

  test('have fewer when their histories are long', async () => {
    const all = cards(100, { reviews: answers(1_000) });
    const chunks = await sent(all);
    expect(chunks.length).toBeGreaterThan(1);
    expect(Math.max(...chunks.map((chunk) => chunk.size))).toBeLessThan(1_000_100);
    expect(chunks.flatMap((chunk) => chunk.cards)).toEqual(all);
  });

  test('say what each note says once, with the first of its cards', async () => {
    // Two cards of each note, not one after the other.
    const all = [0, 1].flatMap((ord) =>
      cards(400).map((card, note) => ({ ...card, look: { type: 0, note: note + 1, ord } })),
    );
    const noteOf = vi.fn(async (note: number) => (note === 7 ? undefined : { data: `t${'x'.repeat(5_000)}${note}` }));
    const chunks = await sent(all, noteOf);
    expect(Math.max(...chunks.map((chunk) => chunk.size))).toBeLessThan(1_000_100);
    const looks = chunks.flatMap((chunk) => chunk.cards).map(({ look }) => look);
    expect(looks.map((look) => [look?.note, look?.ord])).toEqual(all.map(({ look }) => [look.note, look.ord]));
    const told = looks.flatMap((look) => (look?.text ? [look] : []));
    expect(told.map(({ note, ord }) => [note, ord])).toEqual(
      Array.from({ length: 400 }, (_, note) => [note + 1, 0]).filter(([note]) => note !== 7),
    );
    expect(told[0]?.text?.data).toMatch(/^tx{5000}1$/);
  });
});
