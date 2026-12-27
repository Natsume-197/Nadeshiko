import type { CapturedNetworkRequest } from 'posthog-js';
import { describe, expect, test } from 'vitest';
import { sessionReplayOptions } from './sessionReplay';

/** What a replay would keep of these addresses. */
function kept(...addresses: string[]): string[] {
  const mask = sessionReplayOptions?.maskCapturedNetworkRequestFn;
  return addresses.flatMap((name) => mask?.({ name } as CapturedNetworkRequest)?.name ?? []);
}

describe('the requests that a session replay keeps', () => {
  test("are none of those for the files of the reader's own cards, whose address opens them", () => {
    expect(
      kept(
        'https://cards.test/d/v1.pass/card.html',
        'https://cards.test/d/v1.pass/%E5%82%98.mp3',
        'https://nadeshiko.test/d/own.v1.pass/0193.webp',
      ),
    ).toEqual([]);
  });

  test('do not say which book is open', () => {
    expect(kept('https://nadeshiko.test/es/reader?book=0193')).toEqual(['https://nadeshiko.test/es/reader']);
  });

  test('are all the others', () => {
    const others = [
      'https://nadeshiko.test/en/d/decks',
      'https://cards.test/t/lapis/1.0/card.html',
      'https://cdn.test/a.mp3',
    ];
    expect(kept(...others)).toEqual(others);
  });
});
