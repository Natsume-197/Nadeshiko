import { describe, expect, it } from 'vitest';
import type { GrammarLessonText } from '@app/services/grammar/loadPoints';
import { type Candidate, lengthPenalty, pickSentences, SCENES } from '@app/services/grammar/pickSentences';

const text = (overrides: Partial<GrammarLessonText> = {}): GrammarLessonText => ({
  meaning: 'm',
  summary: 's',
  details: { category: 'c', attachesTo: 'a', register: 'r' },
  structure: { standard: [{ attachesTo: 'Verb', form: [{ t: 'Verb (て)' }, { t: 'もいい', g: 'core' }] }], formal: [] },
  usage: [{ heading: 'h', paragraphs: ['p'], examples: ['ですか'] }],
  synonyms: [],
  related: [],
  ...overrides,
});

let id = 0;
const candidate = (content: string, mediaId = 1): Candidate => {
  id++;
  return { segmentId: id, publicId: `p${id}`, mediaId, content, b: 0, e: 2 };
};

describe('pickSentences', () => {
  it('gives each find a sentence that fits it and none to an abstract row', () => {
    const fits = candidate('入ってもいいですか', 2);
    const picks = pickSentences(text(), [candidate('いいよ'), fits]);
    expect(picks.usage[0]?.[0]?.publicId).toBe(fits.publicId);
    expect(picks.structure.standard).toEqual([null]);
  });

  it('never shows a sentence twice and prefers a title not used yet', () => {
    const a = candidate('見てもいいですか', 1);
    const b = candidate('食べてもいいですか', 1);
    const c = candidate('行ってもいいですか', 2);
    const picks = pickSentences(
      text({ usage: [{ heading: 'h', paragraphs: ['p'], examples: ['ですか', 'ですか'] }] }),
      [a, b, c],
    );
    const ids = picks.usage[0]?.map((p) => p?.publicId);
    expect(new Set(ids).size).toBe(2);
    expect(picks.scenes.map((p) => p.publicId)).not.toContain(ids?.[0]);
  });

  it('serves the scarcest slot first', () => {
    const rare = candidate('よろしいですか', 1);
    const picks = pickSentences(
      text({ usage: [{ heading: 'h', paragraphs: ['p'], examples: ['ですか', 'よろしい'] }] }),
      [rare, candidate('いいですか', 2)],
    );
    expect(picks.usage[0]?.[1]?.publicId).toBe(rare.publicId);
  });

  it('with pinned only, shows nothing else', () => {
    const pinned = candidate('いいですか', 1);
    const picks = pickSentences(text(), [candidate('もいいですか', 2), pinned], {
      pinned: [pinned.publicId],
      pinnedOnly: true,
    });
    expect(picks.usage[0]?.[0]?.publicId).toBe(pinned.publicId);
    expect(picks.scenes).toEqual([]);
  });

  it('fills at most nine scenes, comfortable lengths first', () => {
    const many = Array.from({ length: 20 }, (_, i) => candidate('あ'.repeat(4 + i), i));
    const picks = pickSentences(text({ usage: [{ heading: 'h', paragraphs: ['p'], examples: [] }] }), many);
    expect(picks.scenes).toHaveLength(SCENES);
    expect(lengthPenalty('あ'.repeat(16))).toBeLessThan(lengthPenalty('あ'.repeat(60)));
  });
});
