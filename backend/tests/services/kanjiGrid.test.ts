import { expect, test } from 'vitest';
import { classify, type GridWord } from '@app/services/kanjiGrid';

function word(text: string, ruby?: string, trouble = false, known = true): GridWord {
  return { text, known, trouble, parts: ruby ? [{ text: '食', ruby }] : null };
}
test('shared or repeated characters do not turn one word into multiple observations', () => {
  expect(classify([word('時々'), word('時々'), word('多々'), word('食べる', 'た')]).weak).toBe('時多食');
  expect(classify([word('食事', 'しょく'), word('食堂', 'しょく')]).familiar).toBe('');
});
test('distinct readings or three words are independent signals of familiarity', () => {
  expect(classify([word('食事', 'しょく'), word('食べる', 'た')]).familiar).toBe('食');
  expect(classify([word('食事'), word('食べる'), word('食堂')]).familiar).toBe('食');
  expect(
    classify([{ ...word('食事'), parts: [{ text: '食事', ruby: 'しょくじ' }] }, word('食べる', 'た')]).familiar,
  ).toBe('');
});
test('struggling takes priority for half or more of the evidence, kana do not appear', () => {
  const result = classify([
    word('食事', 'しょく', true),
    word('食べる', 'た'),
    word('読む', undefined, false, false),
    word('こんにちは'),
  ]);
  expect(result.struggling).toBe('食事');
  expect(result.learning).toBe('読');
  expect(classify([])).toEqual({ weak: '', learning: '', familiar: '', struggling: '' });
});
