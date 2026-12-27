import { beforeEach, describe, expect, test, vi } from 'vitest';

const SRC = 'http://cards.localhost:3100/d/a.b.c/card.html';
const POLICY = "sandbox allow-scripts; default-src 'none'; script-src http://cards.localhost:3100 'unsafe-inline'";
const HTML = '<!doctype html>\n<html><head><title>Card</title></head><body>殺生</body></html>';

let phone: typeof import('./imitatedPhone');
const answer = vi.fn();
beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('fetch', answer);
  answer
    .mockReset()
    .mockImplementation(async () => new Response(HTML, { headers: { 'Content-Security-Policy': POLICY } }));
  phone = await import('./imitatedPhone');
});

test('it is seen in a card that has less room than its place, or more, and only on this computer', () => {
  expect(phone.isShrunk(SRC, 405, 169)).toBe(true);
  expect(phone.isShrunk(SRC, 400, 500)).toBe(true);
  // A rounding, a bar to scroll, one that is hidden, and what is not a size.
  for (const [place, width] of [
    [405, 405],
    [405, 404],
    [405, 390],
    [0, 405],
    [405, 0],
    [405, Number.NaN],
  ] as const)
    expect(phone.isShrunk(SRC, place, width)).toBe(false);
  for (const src of [
    'https://cards.nadeshiko.co/d/a/card.html',
    'https://evil.test/.localhost/',
    'https://a.localhost.evil.test/',
    'about:blank',
  ])
    expect(phone.isShrunk(src, 405, 169)).toBe(false);
});

describe('the page as text', () => {
  const read = (text: string | null) => decodeURIComponent(text?.replace('data:text/html;charset=utf-8,', '') ?? '');

  test('is the same one, with its policy and the folder of its files', async () => {
    expect(phone.textOfPage(SRC)).toBeNull();
    const text = read(await phone.loadPageAsText(SRC));
    expect(text).toContain(`content="default-src 'none'; script-src http://cards.localhost:3100 'unsafe-inline'">`);
    expect(text).toContain(`<base href="${SRC}">`);
    expect(text).toContain('殺生');
    // The next ones have it at once, each with its own folder.
    const other = SRC.replace('a.b.c', 'd.e.f');
    expect(read(phone.textOfPage(other))).toContain(`<base href="${other}">`);
    expect(phone.textOfPage('https://cards.nadeshiko.co/d/a/card.html')).toBeNull();
  });

  test('is not there without its policy, or when it cannot be brought', async () => {
    for (const reply of [
      new Response(HTML),
      new Response('', { status: 503, headers: { 'Content-Security-Policy': POLICY } }),
    ]) {
      answer.mockResolvedValueOnce(reply);
      expect(await phone.loadPageAsText(SRC)).toBeNull();
    }
    answer.mockRejectedValueOnce(new TypeError('offline'));
    expect(await phone.loadPageAsText(SRC)).toBeNull();
    expect(phone.textOfPage(SRC)).toBeNull();
  });
});
