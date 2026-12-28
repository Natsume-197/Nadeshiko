import { describe, expect, it } from 'vitest';
import { sanitizeRequestUrl } from './logRedaction';

describe('sanitizeRequestUrl', () => {
  it('replaces credential values whatever case the name arrived in', () => {
    expect(sanitizeRequestUrl('/v1/auth/magic-link/verify?Token=abc&callbackURL=%2Fen')).toBe(
      '/v1/auth/magic-link/verify?Token=%5BRedacted%5D&callbackURL=%2Fen',
    );
  });

  it('leaves a URL without credentials as it was', () => {
    expect(sanitizeRequestUrl('/en/search/neko?category=ANIME')).toBe('/en/search/neko?category=ANIME');
  });

  it('hides what opens the files of a reader’s deck, and how they are called', () => {
    expect(sanitizeRequestUrl('/d/1a.2b.abc/%E7%8C%AB.mp3?t=1')).toBe('/d/[Redacted]?t=1');
    expect(sanitizeRequestUrl('/en/d/story')).toBe('/en/d/story');
  });

  it('drops the query rather than leak it when the URL cannot be parsed', () => {
    expect(sanitizeRequestUrl('http://[bad/x?token=abc')).toBe('http://[bad/x');
  });
});
