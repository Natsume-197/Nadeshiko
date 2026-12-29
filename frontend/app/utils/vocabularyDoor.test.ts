import { describe, expect, test } from 'vitest';
import { vocabularyDoorOf, vocabularyPath } from './vocabularyDoor';

describe('vocabularyPath', () => {
  test('names the door it is reached through', () => {
    expect(vocabularyPath('profile')).toBe('/tools/vocabulary?via=profile');
  });

  test('keeps what else the page is asked for, and the word is escaped', () => {
    expect(vocabularyPath('browse', { q: 'やっぱり & co' })).toBe(
      '/tools/vocabulary?q=%E3%82%84%E3%81%A3%E3%81%B1%E3%82%8A+%26+co&via=browse',
    );
  });
});

describe('vocabularyDoorOf', () => {
  test('a door that is counted', () => {
    expect(vocabularyDoorOf('notice', true)).toBe('notice');
    expect(vocabularyDoorOf('search', false)).toBe('search');
  });

  test('anything else is a link from this site, or the address typed or kept', () => {
    expect(vocabularyDoorOf(undefined, true)).toBe('link');
    expect(vocabularyDoorOf('elsewhere', true)).toBe('link');
    expect(vocabularyDoorOf(['profile'], false)).toBe('direct');
    expect(vocabularyDoorOf(undefined, false)).toBe('direct');
  });
});
