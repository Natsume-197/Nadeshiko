import { describe, expect, it } from 'vitest';
import { withoutOpenBook } from './withoutOpenBook';

describe('withoutOpenBook', () => {
  it('takes the open book out of every address, wherever it is', () => {
    expect(
      withoutOpenBook({
        $current_url: 'https://nadeshiko.co/es/reader?book=abc&listening=',
        $referrer: 'https://nadeshiko.co/es/reader?book=abc',
        inner: { list: ['see https://nadeshiko.co/ja/reader?book=abc now'], left: 3 },
      }),
    ).toEqual({
      $current_url: 'https://nadeshiko.co/es/reader',
      $referrer: 'https://nadeshiko.co/es/reader',
      inner: { list: ['see https://nadeshiko.co/ja/reader now'], left: 3 },
    });
  });

  it('also out of an address between quotes, inside a longer text', () => {
    expect(withoutOpenBook(['<a href="https://nadeshiko.co/es/reader?book=abc">', '/reader?book=a\nnext'])).toEqual([
      '<a href="https://nadeshiko.co/es/reader">',
      '/reader\nnext',
    ]);
  });

  it('leaves the rest as it is', () => {
    const sent = { $current_url: 'https://nadeshiko.co/es/search?query=x', at: undefined };
    expect(withoutOpenBook(sent)).toBe(sent);
    expect(withoutOpenBook(undefined)).toBeUndefined();
  });
});
