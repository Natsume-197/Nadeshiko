import { expect, test } from 'vitest';
import { countTitleKanji } from '@app/services/media/countTitleKanji';

test('counts distinct ideographs across all episodes, including supplementary characters', () => {
  expect(countTitleKanji([{ text: '今日は今日。12abc' }, { text: '日本語と𠮷と𠮷' }])).toBe(5);
  expect(countTitleKanji([{ text: 'カタカナ・ひらがな！' }])).toBe(0);
  expect(countTitleKanji([])).toBe(0);
});
