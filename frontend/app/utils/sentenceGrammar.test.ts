import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BASIC_GRAMMAR, forgetSentenceGrammar, loadSentenceGrammar } from './sentenceGrammar';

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

describe('BASIC_GRAMMAR', () => {
  const dir = join(__dirname, '../../../backend/app/services/grammar/points/n5');
  const slugs = readdirSync(dir)
    .filter((file) => file.endsWith('.yml') && !file.startsWith('_'))
    .map((file) =>
      readFileSync(join(dir, file), 'utf8')
        .match(/^slug:\s*(.+)$/m)?.[1]
        ?.trim(),
    );

  it('names only N5 points that exist, and leaves out the ones readers look for', () => {
    expect(slugs).toContain('te-iru');
    expect([...BASIC_GRAMMAR].filter((slug) => !slugs.includes(slug))).toEqual([]);
    for (const wanted of ['te-iru', 'tai', 'nagara', 'te-mo-ii']) expect(BASIC_GRAMMAR.has(wanted)).toBe(false);
    for (const everywhere of ['wa-topic', 'wo', 'da', 'ta-past']) expect(BASIC_GRAMMAR.has(everywhere)).toBe(true);
  });
});
