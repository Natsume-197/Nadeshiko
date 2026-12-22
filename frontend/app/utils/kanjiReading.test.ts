import { describe, expect, it } from 'vitest';
import { kanjiReadingsInWord } from './kanjiReading';

const READINGS: Record<string, string[]> = {
  彼: ['ヒ', 'かれ', 'かの', 'か.の'],
  女: ['ジョ', 'ニョ', 'おんな', 'め'],
  手: ['シュ', 'て'],
  紙: ['シ', 'かみ'],
  学: ['ガク', 'まな.ぶ'],
  校: ['コウ'],
  食: ['ショク', 'た.ぶ', 'た.べる'],
  一: ['イチ', 'イツ', 'ひと-'],
  生: ['セイ', 'ショウ', 'い.きる'],
  今: ['コン', 'いま'],
  日: ['ニチ', 'ジツ', 'ひ', '-び', '-か'],
};

const read = (...pairs: Array<[string, string]>) =>
  Object.fromEntries(
    kanjiReadingsInWord(
      pairs.map(([text, reading]) => ({ text, reading })),
      (character) => READINGS[character] ?? [],
    ),
  );

describe('kanjiReadingsInWord', () => {
  it('splits one ruby over the kanji it covers', () => {
    expect(read(['彼女', 'かのじょ'])).toEqual({ 彼: 'かの', 女: 'ジョ' });
  });

  it('sees through voicing and a doubled consonant', () => {
    expect(read(['手紙', 'てがみ'])).toEqual({ 手: 'て', 紙: 'かみ' });
    expect(read(['学校', 'がっこう'])).toEqual({ 学: 'ガク', 校: 'コウ' });
    expect(read(['一生', 'いっしょう'])).toEqual({ 一: 'イチ', 生: 'ショウ' });
  });

  it('tells readings with one stem apart by the kana that follow', () => {
    expect(read(['食', 'た'], ['べる', ''])).toEqual({ 食: 'た.べる' });
  });

  it('claims nothing when no readings explain the ruby, or a kanji is unknown', () => {
    expect(read(['今日', 'きょう'])).toEqual({});
    expect(read(['魔女', 'まじょ'])).toEqual({});
  });
});
