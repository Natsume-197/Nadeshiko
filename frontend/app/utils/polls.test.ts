import { describe, expect, it } from 'vitest';
import type { Poll } from '@brigadasos/nadeshiko-sdk';
import { pendingHomePolls, pollClosingLabel, pollPercent, readDismissedPolls, writeDismissedPolls } from './polls';

function poll(overrides: Partial<Poll> = {}): Poll {
  return {
    id: 'p1',
    question: 'Q',
    multiple: false,
    audience: 'ALL',
    closesAt: null,
    isOpen: true,
    voterCount: 0,
    options: [],
    myVote: null,
    canVote: true,
    restricted: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

const t = (key: string, params?: Record<string, unknown>) => (params ? `${key}:${String(params.when)}` : key);

describe('pollPercent', () => {
  it('rounds and stays at 0 when hidden or empty', () => {
    expect(pollPercent(1, 3)).toBe(33);
    expect(pollPercent(null, 3)).toBe(0);
    expect(pollPercent(0, 0)).toBe(0);
  });
});

describe('pollClosingLabel', () => {
  const now = Date.parse('2026-12-01T00:00:00Z');
  it('says closed, nothing for open-ended polls, and the time left otherwise', () => {
    expect(pollClosingLabel({ isOpen: false, closesAt: null }, t, 'en', now)).toBe('polls.closed');
    expect(pollClosingLabel({ isOpen: true, closesAt: null }, t, 'en', now)).toBeNull();
    expect(pollClosingLabel({ isOpen: true, closesAt: '2026-12-06T00:00:00Z' }, t, 'en', now)).toBe(
      'polls.closes:in 5 days',
    );
    expect(pollClosingLabel({ isOpen: true, closesAt: '2026-12-01T03:00:00Z' }, t, 'en', now)).toBe(
      'polls.closes:in 3 hours',
    );
  });
});

describe('pendingHomePolls', () => {
  it('keeps the open polls the reader can still vote in, newest first', () => {
    const polls = [
      poll({ id: 'voted', myVote: ['o'], canVote: false }),
      poll({ id: 'first' }),
      poll({ id: 'dismissed' }),
      poll({ id: 'patrons', audience: 'PATRONS', canVote: false, restricted: true }),
      poll({ id: 'second' }),
    ];
    expect(pendingHomePolls(polls, new Set(['dismissed']), true).map((p) => p.id)).toEqual(['first', 'second']);
    expect(pendingHomePolls([polls[3]!], new Set(), false)).toEqual([]);
    expect(pendingHomePolls([poll({ id: 'open', canVote: false })], new Set(), false).map((p) => p.id)).toEqual([
      'open',
    ]);
  });
});

describe('dismissed polls storage', () => {
  it('round-trips ids and survives bad or missing storage', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    };
    writeDismissedPolls(storage, new Set(['a', 'b']));
    expect([...readDismissedPolls(storage)]).toEqual(['a', 'b']);
    store.set('nd-dismissed-polls', '{oops');
    expect(readDismissedPolls(storage).size).toBe(0);
    expect(readDismissedPolls(null).size).toBe(0);
  });
});
