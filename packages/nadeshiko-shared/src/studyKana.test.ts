import { describe, expect, it } from 'vitest';
import { isKanaTarget, kanjiTarget, parseStudyCardKey, studyCardKey, targetCharacter, targetSkill } from './study';
import { KANA_PAIR_BASE, kanaCourse, kanaLookalikes, kanaRows, kanaUnits, readsAs, romajiOf } from './studyKana';

describe('kana to study', () => {
  it('has the usual kana, from the basic ones to the combined ones', () => {
    const units = (script: 'hiragana' | 'katakana') => kanaRows(script).flatMap((row) => row.units);
    // 46 basic, 25 voiced and 33 combined; katakana has 20 more for words of other languages.
    expect(units('hiragana')).toHaveLength(104);
    expect(units('katakana')).toHaveLength(124);
    expect(new Set(units('katakana')).size).toBe(124);
    expect(kanaRows('hiragana').map((row) => row.id)).toEqual(
      'a ka sa ta na ha ma ya ra wa ga za da ba pa kya sha cha nya hya mya rya gya ja bya pya'.split(' '),
    );
  });

  it('keeps each mark in a course before the rows whose words can have it', () => {
    expect(kanaCourse('hiragana')).toMatch(/^あいうえお.*をんがぎ.*ぺぽっきゃきゅ.*ぴょ$/u);
    expect(kanaCourse('katakana')).toMatch(/^ーアイウエオ.*ペポッキャ.*ヴォ$/u);
    expect(kanaUnits(kanaCourse('hiragana'))).toHaveLength(105);
  });

  it('splits words into units, a pair with its small kana', () => {
    expect(kanaUnits('きょうしゃ')).toEqual(['きょ', 'う', 'しゃ']);
    expect(kanaUnits('ちょっと')).toEqual(['ちょ', 'っ', 'と']);
    expect(kanaUnits('ファイル')).toEqual(['ファ', 'イ', 'ル']);
    expect(kanaUnits('コーヒー')).toEqual(['コ', 'ー', 'ヒ', 'ー']);
  });

  it('takes any usual romaji, in any case', () => {
    expect(romajiOf('し')).toEqual(['shi', 'si']);
    expect(readsAs('シ', ' SHI ')).toBe(true);
    expect(readsAs('し', 'si')).toBe(true);
    expect(readsAs('しゃ', 'sya')).toBe(true);
    expect(readsAs('ちょ', 'cho')).toBe(true);
    expect(readsAs('つ', 'su')).toBe(false);
    expect(readsAs('を', 'o')).toBe(true);
    expect(readsAs('あ', '')).toBe(false);
  });

  it('names the lookalikes in the same script', () => {
    expect(kanaLookalikes('シ')).toEqual(expect.arrayContaining(['ツ', 'ン']));
    expect(kanaLookalikes('ぬ')).toEqual(['め']);
    expect(kanaLookalikes('か')).toEqual([]);
  });
});

describe('kana cards', () => {
  it('have their own keys and targets, a pair in its own range', () => {
    const a = kanjiTarget('あ', 'recognition');
    expect(isKanaTarget(a)).toBe(true);
    expect(studyCardKey(a, 'あ')).toBe('kana:あ:recognition');
    const kya = kanjiTarget('きゃ', 'writing');
    expect(kya).toBeLessThanOrEqual(-KANA_PAIR_BASE);
    expect(targetCharacter(kya)).toBe('きゃ');
    expect(targetSkill(kya)).toBe('writing');
    expect(targetSkill(kanjiTarget('キャ', 'recognition'))).toBe('recognition');
    expect(studyCardKey(kya, 'きゃ')).toBe('kana:きゃ:writing');
    expect(parseStudyCardKey('kana:きゃ:writing')).toEqual({ wordId: kya, reading: 'きゃ', kind: 'writing' });
    expect(parseStudyCardKey('kana:ー:writing')).toBeNull();
    expect(parseStudyCardKey('kana:きゅあ:writing')).toBeNull();
    // Kanji keep theirs.
    const mizu = kanjiTarget('水', 'writing');
    expect(isKanaTarget(mizu)).toBe(false);
    expect(studyCardKey(mizu, '水')).toBe('kanji:水:writing');
  });
});
