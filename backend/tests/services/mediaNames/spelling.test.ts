import { describe, expect, it } from 'vitest';
import { capitalizedWords, nameKey, namesInBoth, readingKey, romanize } from '@app/services/mediaNames/spelling';

describe('the spelling of names', () => {
  it.each([
    ['てるはし', 'teruhashi'],
    ['しょうた', 'shouta'],
    ['きっぺい', 'kippei'],
    ['まっちゃ', 'matcha'],
    ['りゅうじ', 'ryuuji'],
    ['ヤガミ', 'yagami'],
    ['ローラ', 'roora'],
  ])('writes %s as %s', (kana, romaji) => {
    expect(romanize(kana)).toBe(romaji);
  });

  it('gives every way of writing one name the same key', () => {
    expect(new Set(['Yuuko', 'Yūko', 'Yuko', 'Yuuko-'].map((name) => nameKey(name.normalize('NFD'))))).toEqual(
      new Set(['yuko']),
    );
    expect(nameKey('Ohta')).toBe(readingKey('おおた'));
    expect(nameKey('Ohara')).toBe(readingKey('おはら'));
    expect(nameKey('Satou')).toBe(readingKey('さとう'));
  });

  it('takes a capital that opens a sentence as a possible name, but not as an English word', () => {
    expect(capitalizedWords("Light's here. Is that Light?")).toEqual(new Set(['light', 'is', '=light']));
    expect(capitalizedWords('Light rain. And Yagami?')).toEqual(new Set(['light', 'and', 'yagami', '=yagami']));
  });

  it('keeps what both translations write alike: a name, not a word', () => {
    expect(namesInBoth('The Moon and Yūko', 'La Luna y Yuko')).toEqual(new Set(['yuko', '=yuko']));
    expect(namesInBoth('Where is Misa?', '¿Dónde está?')).toEqual(new Set());
  });
});
