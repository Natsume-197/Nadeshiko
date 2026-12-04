import { describe, expect, it } from 'vitest';
import { learnMatchScore, learnQuery, learnSearch, normalizeLearnText, romajiToKana } from './learnSearch';

describe('normalizeLearnText', () => {
  it('folds case, width, katakana, accents and reading dots', () => {
    expect(normalizeLearnText('  ＴＡＢＥＲＵ ')).toBe('taberu');
    expect(normalizeLearnText('タベル')).toBe('たべる');
    expect(normalizeLearnText('Pequeño')).toBe('pequeno');
    expect(normalizeLearnText('た.べる')).toBe('たべる');
    expect(normalizeLearnText('食べる')).toBe('食べる');
  });
});

describe('learnQuery', () => {
  it('reads a trimmed string and caps it', () => {
    expect(learnQuery(' 勉強 ')).toBe('勉強');
    expect(learnQuery(undefined)).toBe('');
    expect(learnQuery(['a'])).toBe('');
    expect(learnQuery('x'.repeat(80))).toHaveLength(50);
  });
});

describe('learnMatchScore', () => {
  const eat = { names: ['食べる', 'たべる'], meanings: ['to eat; to live on (e.g. a salary)'] };

  it('ranks the spelling and reading before the meaning', () => {
    expect(learnMatchScore('食べる', eat)).toBe(0);
    expect(learnMatchScore('タベル', eat)).toBe(0);
    expect(learnMatchScore('食', eat)).toBe(1);
    expect(learnMatchScore('べる', eat)).toBe(2);
    expect(learnMatchScore('eat', eat)).toBe(3);
    expect(learnMatchScore('to eat', eat)).toBe(3);
    expect(learnMatchScore('salary', eat)).toBe(4);
    expect(learnMatchScore('drink', eat)).toBeNull();
    expect(learnMatchScore('  ', eat)).toBeNull();
  });

  it('ignores missing fields and parenthesised notes', () => {
    expect(learnMatchScore('estar', { names: [null], meanings: ['estar (objetos animados); existir'] })).toBe(3);
  });
});

describe('learnSearch', () => {
  const list = [
    { word: '学生', reading: 'がくせい', gloss: 'student' },
    { word: '勉強', reading: 'べんきょう', gloss: 'study' },
    { word: '学校', reading: 'がっこう', gloss: 'school' },
  ];
  const fields = (item: (typeof list)[number]) => ({ names: [item.word, item.reading], meanings: [item.gloss] });

  it('keeps the matches, best first, then in list order', () => {
    expect(learnSearch('学', list, fields).map((item) => item.word)).toEqual(['学生', '学校']);
    expect(learnSearch('stud', list, fields).map((item) => item.word)).toEqual(['学生', '勉強']);
    expect(learnSearch('study', list, fields).map((item) => item.word)).toEqual(['勉強']);
  });

  it('stops at the limit', () => {
    expect(learnSearch('学', list, fields, 1)).toHaveLength(1);
  });
});

describe('romajiToKana', () => {
  it('reads Hepburn, Kunrei and typing spellings', () => {
    expect(romajiToKana('taberu')).toBe('たべる');
    expect(romajiToKana('benkyou')).toBe('べんきょう');
    expect(romajiToKana('gakkou')).toBe('がっこう');
    expect(romajiToKana('matcha')).toBe('まっちゃ');
    expect(romajiToKana('konnichiha')).toBe('こんにちは');
    expect(romajiToKana('shimbun')).toBe('しんぶん');
    expect(romajiToKana('tsukue')).toBe('つくえ');
    expect(romajiToKana('tukue')).toBe('つくえ');
    expect(romajiToKana('hon')).toBe('ほん');
    expect(romajiToKana('minna')).toBe('みんな');
    expect(romajiToKana('honn')).toBe('ほん');
    expect(romajiToKana("kin'en")).toBe('きんえん');
    expect(romajiToKana('te mo ii')).toBe('てもいい');
    expect(romajiToKana('Sushi')).toBe('すし');
  });

  it('gives up on what is not romaji', () => {
    expect(romajiToKana('water')).toBeNull();
    expect(romajiToKana('食べる')).toBeNull();
    expect(romajiToKana('estudiar')).toBeNull();
    expect(romajiToKana('')).toBeNull();
  });

  it('lets a romaji query find a word by its reading', () => {
    const eat = { names: ['食べる', 'たべる'], meanings: ['to eat'] };
    expect(learnMatchScore('taberu', eat)).toBe(0);
    expect(learnMatchScore('tabe', eat)).toBe(1);
    expect(learnMatchScore('TABERU', eat)).toBe(0);
  });
});
