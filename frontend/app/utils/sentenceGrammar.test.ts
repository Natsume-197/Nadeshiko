import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetSentenceGrammar, loadSentenceGrammar } from './sentenceGrammar';

const POINTS = [
  { slug: 'tai', name: 'たい', pattern: '〜たい', meaning: 'want to', level: 'N5', spans: [{ b: 2, e: 4 }] },
];
const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);

beforeEach(() => {
  fetchMock.mockReset();
  forgetSentenceGrammar('abcdefghijkl');
});

describe('loadSentenceGrammar', () => {
  it('asks once however many times the list is warmed and opened', async () => {
    fetchMock.mockResolvedValue({ points: POINTS });

    void loadSentenceGrammar('abcdefghijkl');
    expect(await loadSentenceGrammar('abcdefghijkl')).toEqual(POINTS);

    expect(fetchMock.mock.calls).toEqual([['/api/grammar/sentence/abcdefghijkl', { retry: 0 }]]);
  });

  it('asks again after a failure', async () => {
    fetchMock.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({ points: POINTS });

    await expect(loadSentenceGrammar('abcdefghijkl')).rejects.toThrow('down');
    expect(await loadSentenceGrammar('abcdefghijkl')).toEqual(POINTS);
  });
});
