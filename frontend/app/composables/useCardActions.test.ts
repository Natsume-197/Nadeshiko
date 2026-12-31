// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from 'vitest';
import { studyI18n } from '../../test/study-i18n';
import { scene, studyCard } from '../../test/study-fixtures';
import type { RestingCards } from '~/utils/study';
import { hasChangedSince } from '~/utils/studyChanges';
import { useCardActions } from './useCardActions';

vi.mock('~/utils/apiError', () => ({ handleApiError: vi.fn() }));
vi.mock('~/utils/posthogClient', () => ({ posthog: { capture: vi.fn() } }));

vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({ formatNumber: (value: number) => value.toLocaleString('en') }));
vi.stubGlobal('userStore', () => ({ userId: '7' }));
/** The line that says what was done, while it is there. */
let line: { message: string; undo?: () => unknown; ms?: number } | null;
vi.stubGlobal('useActionToast', () => (message: string, _: string, undo?: () => unknown, ms?: number) => {
  const own = { message, undo, ms };
  line = own;
  return () => {
    if (line === own) line = null;
  };
});

/** The requests, as "POST /cards/actions suspend 500", and what the server says to each. */
let sent: Array<{ path: string; method: string; body: Record<string, unknown> }>;
let answer: (path: string, body: Record<string, unknown>) => unknown;

beforeEach(() => {
  sent = [];
  line = null;
  answer = acted();
  vi.stubGlobal('$fetch', async (path: string, { method = 'GET', body = {} } = {}) => {
    sent.push({ path: path.replace('/v1/user/study', ''), method, body });
    return answer(path, body);
  });
});

/** What the server says of an action on cards that are all there. */
const acted =
  (more: Partial<{ cards: number; undo: string[] } & RestingCards> = {}) =>
  (_: string, body: Record<string, unknown>) => ({
    cards: (body.keys as string[] | undefined)?.length ?? 0,
    undo: [],
    paused: [],
    known: [],
    ignored: [],
    ...more,
  });
const keys = (count: number) => Array.from({ length: count }, (_, i) => `${i + 1}:よみ:reading`);
const actions = () => sent.map(({ body }) => `${body.action} ${(body.keys as string[]).length}`);

test('many cards go 500 at a time, and one Undo takes back all of them', async () => {
  const cards = useCardActions(vi.fn());
  const all = keys(1200);
  answer = (path, body) => acted({ paused: (body.keys as string[]).slice(0, 1) })(path, body);

  await cards.act('suspend', all);

  expect(actions()).toEqual(['suspend 500', 'suspend 500', 'suspend 200']);
  expect(line?.message).toBe('1,200 cards suspended');
  expect(cards.changes.value).toBe(1);

  sent = [];
  await line?.undo?.();

  expect(actions()).toEqual(['resume 499', 'resume 499', 'resume 199']);
  expect(sent.flatMap(({ body }) => body.keys)).toEqual(all.filter((_, i) => i % 500 !== 0));
  expect(line).toEqual({ message: 'Undone' });
  expect(cards.changes.value).toBe(2);
  expect(sent.every(({ body }) => body.reader === 7 && body.existing)).toBe(true);
});

test('what was read before is old, even of a page that is not there any more', async () => {
  const before = Date.now() - 1;
  localStorage.clear();
  const cards = useCardActions(vi.fn());
  await cards.act('suspend', keys(1));
  expect(hasChangedSince(before)).toBe(true);
});

test('cards started over are taken back by the answers that did it', async () => {
  const cards = useCardActions(vi.fn());
  answer = acted({ undo: ['a', 'b'] });

  await cards.act('restart', keys(2));
  await line?.undo?.();

  expect(sent[1]).toEqual({ path: '/undo', method: 'POST', body: { reader: 7, clientIds: ['a', 'b'] } });
});

test('when a request fails, what was done before it can still be taken back', async () => {
  const cards = useCardActions(vi.fn());
  answer = (path, body) => {
    if (sent.length === 2) throw new Error('no connection');
    return acted()(path, body);
  };

  await cards.act('remove', keys(1500));

  expect(actions()).toEqual(['remove 500', 'remove 500']);
  expect(line?.message).toBe('500 cards deleted');
  expect(cards.progress.value).toBeNull();

  answer = acted();
  sent = [];
  await line?.undo?.();
  expect(actions()).toEqual(['restore 500']);
});

test('only what was done last can be taken back, for as long as many cards need, and nothing of another account', async () => {
  const cards = useCardActions(vi.fn());
  await cards.act('suspend', keys(3));
  const first = line;
  expect(first?.ms).toBe(12_000);
  await cards.act('known', keys(1));
  expect(line).not.toBe(first);
  expect(line?.message).toBe('1 word marked as known');

  cards.forget();
  expect(line).toBeNull();
});

test('there is no Undo when nothing changed: done already, as after a lost answer, or the cards are gone', async () => {
  const cards = useCardActions(vi.fn());
  const [some, one] = [keys(2), keys(1)];

  answer = acted({ paused: some });
  await cards.act('suspend', some);
  expect(line).toEqual({ message: '2 cards suspended' });

  answer = acted({ undo: [] });
  await cards.act('restart', some);
  expect(line).toEqual({ message: '2 cards forgotten, they are new again' });

  answer = acted({ cards: 0 });
  expect(await cards.act('suspend', one)).toEqual(one);
  expect(line).toEqual({ message: '0 cards suspended' });
});

test('nothing done leaves nothing to undo', async () => {
  const cards = useCardActions(vi.fn());
  answer = () => {
    throw new Error('no connection');
  };

  await cards.act('remove', keys(3));

  expect(line).toBeNull();
});

test('a card moved to another word goes back with its scene', async () => {
  const moved = vi.fn();
  const cards = useCardActions(moved);
  const card = studyCard('1:ひとけ:reading', { scene: scene(), pinned: true });
  answer = (_, body) => (body.word ? { key: `${(body.word as { wordId: number }).wordId}:x:reading` } : undefined);

  await cards.move(card, { wordId: 2, headword: '人気', reading: 'にんき', gloss: 'popularity' });

  expect(line?.message).toBe('The card is for 人気 now');
  expect(moved).toHaveBeenLastCalledWith('1:ひとけ:reading', '2:x:reading');

  await line?.undo?.();

  expect(sent.map(({ body }) => body)).toEqual([
    { reader: 7, key: '1:ひとけ:reading', word: { wordId: 2, reading: 'にんき' } },
    { reader: 7, key: '2:x:reading', word: { wordId: 1, reading: 'ひとけ' } },
    { reader: 7, key: '1:x:reading', segment: card.scene?.segment.publicId, pinned: true, existing: true },
  ]);
  expect(moved).toHaveBeenLastCalledWith('2:x:reading', '1:x:reading');
});
