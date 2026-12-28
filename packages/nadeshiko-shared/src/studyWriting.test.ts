import { describe, expect, it } from 'vitest';
import { writingCue } from './study';

describe('writing a word in context', () => {
  const moon = { s: '月', d: '月', r: 'ツキ', b: 0, e: 1 };
  it('masks only whole attributed spans and rejects ambiguous repetitions', () => {
    const text = '月と月';
    const other = { ...moon, b: 2, e: 3 };
    expect(writingCue('月', 'つき', text, [moon, other], [0, 1])).toEqual({
      answer: '月',
      cue: 'つき',
      chunks: ['', 'と', ''],
    });
    expect(writingCue('月', 'つき', text, [moon, { ...other, r: 'ゲツ' }], [0, 1])).toBeNull();
    expect(writingCue('月', 'つき', '月と今月', [moon], [0])).toBeNull();
    expect(writingCue('月', 'つき', '今月', [moon], [0])).toBeNull();
  });
  it('requires all the written kanji and a reading for the conjugated form', () => {
    const verb = { s: '見出した', d: '見出す', r: 'ミイダシタ', b: 0, e: 4 };
    const cue = (token: typeof verb) => writingCue('見出す', 'みいだす', `${token.s}。`, [token], [0]);
    expect(cue(verb)).toMatchObject({ answer: '見出した', cue: 'みいだした' });
    expect(cue({ ...verb, r: '' })).toBeNull();
    expect(cue({ ...verb, s: '見いだした', e: 5 })).toBeNull();
  });
  it('rejects bare single-kanji tokens glued inside split surnames or compounds', () => {
    const mogi = { s: '木', d: '木', r: 'キ', b: 9, e: 10 };
    expect(writingCue('木', 'き', '助かった Mr.模木', [mogi], [0])).toBeNull();
    const lightKun = { s: '月', d: '月', r: 'ツキ', b: 0, e: 1 };
    expect(writingCue('月', 'つき', '月くんおはよう', [lightKun], [0])).toBeNull();
    const tree = { s: '木', d: '木', r: 'キ', b: 2, e: 3 };
    expect(writingCue('木', 'き', 'この木の棒', [tree], [0])).toEqual({
      answer: '木',
      cue: 'き',
      chunks: ['この', 'の棒'],
    });
  });
});
