import { describe, expect, test } from 'vitest';
import { deckOrder, deckParts, deckTitle, partKey, sourceOf } from './welcomeGoals';

const media = (publicId: string) => ({
  publicId,
  slug: publicId,
  nameEn: publicId,
  nameJa: publicId,
  nameRomaji: publicId,
  coverUrl: `/${publicId}.webp`,
  category: 'ANIME',
  episodes: 12,
  film: false,
});
const show = { media: media('frieren') };
const lists = (parts: ReturnType<typeof deckParts>) => parts.map(sourceOf);

describe('the first deck', () => {
  test('the first words, or the common ones of the level, come for every goal', () => {
    expect(lists(deckParts(['fun'], undefined))).toEqual([{ kind: 'word_set', list: 'starter-1500' }]);
    expect(lists(deckParts(['fun'], 'n5'))).toEqual([{ kind: 'word_set', list: 'common-2000' }]);
    expect(lists(deckParts(['fun'], 'n3'))).toEqual([{ kind: 'word_set', list: 'common-5000' }]);
  });

  test('the JLPT list after the last one their level is past', () => {
    expect(deckParts(['jlpt'], undefined)[0]).toEqual({ source: { list: 'jlpt-n5' }, why: 'jlpt' });
    expect(deckParts(['jlpt'], 'n4')[0]).toEqual({ source: { list: 'jlpt-n3' }, why: 'jlpt' });
  });

  test('past N2 the common words are known, and N1 stands for them once', () => {
    expect(lists(deckParts(['fun'], 'n2'))).toEqual([{ kind: 'word_set', list: 'jlpt-n1' }]);
    expect(lists(deckParts(['jlpt', 'fun'], 'n2'))).toEqual([{ kind: 'word_set', list: 'jlpt-n1' }]);
  });

  test('the shows first, then the lists, taking turns', () => {
    expect(lists(deckParts(['jlpt', 'anime'], 'n5', [show, { media: media('mushishi') }]))).toEqual([
      { kind: 'media', media: 'frieren' },
      { kind: 'media', media: 'mushishi' },
      { kind: 'word_set', list: 'jlpt-n4' },
      { kind: 'word_set', list: 'common-2000' },
    ]);
  });

  test('no show for anime while there is none to offer, and none without anime', () => {
    expect(lists(deckParts(['anime'], undefined, []))).toEqual([{ kind: 'word_set', list: 'starter-1500' }]);
    expect(lists(deckParts(['fun'], undefined, [show]))).toEqual([{ kind: 'word_set', list: 'starter-1500' }]);
  });

  test('whoever cannot read yet has hiragana and katakana before the rest', () => {
    const parts = deckParts(['anime', 'jlpt'], undefined, [show], { hiragana: 'Hiragana', katakana: 'Katakana' });
    expect(parts.map(({ why }) => why)).toEqual(['hiragana', 'katakana', 'show', 'jlpt', 'common']);
    // Before them, not in turns with them.
    expect(deckOrder(parts)).toBe('list');
    expect(deckOrder(parts.slice(2))).toBe('turns');
    const [first, second] = lists(parts);
    expect(first).toMatchObject({ kind: 'kanji', kanji: { name: 'Hiragana', unit: 'kana', skill: 'recognition' } });
    expect(second).toMatchObject({ kind: 'kanji', kanji: { name: 'Katakana', unit: 'kana', skill: 'recognition' } });
    expect(partKey(parts[0] as (typeof parts)[number])).not.toBe(partKey(parts[1] as (typeof parts)[number]));
  });

  test('a part is the same one in any language, and is not an episode of its show', () => {
    const [es, ja] = ['Hiragana', 'ひらがな'].map(
      (name) => deckParts(['fun'], undefined, [], { hiragana: name, katakana: '' })[0],
    );
    expect(es && ja && partKey(es) === partKey(ja)).toBe(true);
    expect(partKey({ source: show })).not.toBe(partKey({ source: { ...show, episode: 1 } }));
  });

  test('named after the goal that says the most', () => {
    expect(deckTitle(['fun', 'anime'], [])).toEqual({ key: 'welcome.deckNames.anime' });
    const parts = deckParts(['fun', 'jlpt'], 'n5');
    expect(deckTitle(['fun', 'jlpt'], parts)).toEqual({ key: 'welcome.deckNames.jlpt', name: 'N4' });
    expect(deckTitle(['fun'], [])).toEqual({ key: 'welcome.deckNames.fun' });
  });
});
