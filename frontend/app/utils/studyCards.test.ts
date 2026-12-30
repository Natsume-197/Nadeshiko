import type { StudySchedule } from '@brigadasos/nadeshiko-shared/study';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  type CardListing,
  cardStandingOf,
  changeListing,
  formatDueIn,
  formatInterval,
  formatTook,
  listingQuery,
  readListing,
  studyCardsApi,
  undoActions,
} from './studyCards';

const plain = (text: string) => text.replace(/\s+/g, ' ');
const everything: CardListing = {
  q: '',
  filter: 'all',
  mark: null,
  from: null,
  deck: null,
  source: null,
  sort: 'due',
  back: false,
  page: 1,
};

describe('the address of a list', () => {
  test('says only what is not usual, and is read back the same', () => {
    const listing: CardListing = {
      ...everything,
      q: '食べ',
      filter: 'paused',
      mark: 'slipping',
      from: 'anki',
      deck: 3,
      sort: 'lapses',
      back: true,
      page: 3,
    };
    const address = { q: '食べ', filter: 'paused', mark: 'slipping', from: 'anki', sort: 'lapses' };

    expect(listingQuery(everything)).toEqual({});
    expect(listingQuery(listing)).toEqual({ ...address, deck: 3, back: 1, page: 3 });
    expect(readListing({ ...address, deck: '3', back: '1', page: '3' })).toEqual(listing);
  });

  test('has the number of a deck or of a source, and none for what is neither', () => {
    expect(listingQuery({ ...everything, source: 12 })).toEqual({ source: 12 });
    expect(readListing({ source: '12' })).toMatchObject({ deck: null, source: 12 });
    expect(readListing({ deck: 'anki', source: '-3' })).toMatchObject({ deck: null, source: null });
  });

  test.each([
    [{}],
    [{ filter: 'forgotten', mark: 'red', sort: 'constructor', back: 'yes', from: 'moon', page: '-1' }],
    [{ filter: ['new', 'paused'], q: ['a', 'b'], page: '0' }],
    [{ filter: null, page: '1e9' }],
  ])('%o is every card, as they come back', (query) => {
    expect(readListing(query)).toEqual(everything);
  });
});

describe('another list', () => {
  test('starts from its first page, unless the change is the page', () => {
    const listing: CardListing = { ...everything, sort: 'lapses', page: 4 };
    expect(changeListing(listing, { q: '食べ' })).toEqual({ ...listing, q: '食べ', page: 1 });
    expect(changeListing(listing, { page: 5 })).toEqual({ ...listing, page: 5 });
  });

  test.each(['next', 'removed'] as const)('%s has no marks and no origins, and asking for one leaves it', (filter) => {
    const marked: CardListing = { ...everything, filter: 'young', mark: 'slipping', from: 'anki' };
    expect(changeListing(marked, { filter })).toEqual({ ...everything, filter });
    expect(changeListing({ ...everything, filter }, { mark: 'slipping' })).toEqual({ ...everything, mark: 'slipping' });
    expect(changeListing({ ...everything, filter }, { from: 'list' })).toEqual({ ...everything, from: 'list' });
    expect(changeListing({ ...everything, filter }, { q: '食べ' })).toMatchObject({ filter, q: '食べ' });
  });
});

test('a word is mature from three weeks between its reviews, and learning again after a slip', () => {
  const going = (state: StudySchedule['state'], intervalDays: number) => cardStandingOf({ state, intervalDays });
  expect([going('new', 0), going('learning', 0), going('relearning', 40)]).toEqual(['new', 'learning', 'learning']);
  expect([going('review', 1), going('review', 20.9), going('review', 21)]).toEqual(['young', 'young', 'mature']);
});

describe('asking for a list', () => {
  afterEach(() => vi.unstubAllGlobals());

  test('romaji goes with the kana it spells', async () => {
    const fetch = vi.fn().mockResolvedValue({ keys: [] });
    vi.stubGlobal('$fetch', fetch);

    await studyCardsApi.keys({ ...everything, q: 'taberu', filter: 'new' });
    await studyCardsApi.keys({ ...everything, q: 'water' });

    expect(fetch.mock.calls.map(([, options]) => options.query)).toEqual([
      { q: 'taberu', filter: 'new', kana: 'たべる' },
      { q: 'water' },
    ]);
  });
});

describe('taking an action back', () => {
  const before = { paused: ['b'], known: ['c'], ignored: ['d'] };
  const all = ['a', 'b', 'c', 'd'];
  const rest = [
    { action: 'suspend', keys: ['b'] },
    { action: 'known', keys: ['c'] },
    { action: 'ignore', keys: ['d'] },
  ];

  test('a pause wakes only the cards that were awake', () => {
    expect(undoActions('suspend', all, before)).toEqual([{ action: 'resume', keys: ['a'] }]);
  });

  test('whatever woke or hid cards leaves the resting ones resting, each for its own reason', () => {
    expect(undoActions('resume', all, before)).toEqual(rest);
    expect(undoActions('remove', all, before)).toEqual([{ action: 'restore', keys: all }, ...rest]);
  });

  test.each(['known', 'ignore'] as const)('what the reader had said of a word comes back after %s', (action) => {
    expect(undoActions(action, all, before)).toEqual([{ action: 'unmark', keys: ['a', 'b'] }, ...rest]);
  });

  test('cards left for tomorrow come back to the day their answers gave them', () => {
    expect(undoActions('later', ['a', 'b'], before)).toEqual([{ action: 'today', keys: ['a', 'b'] }]);
  });

  test('cards brought back go away again', () => {
    const none = { paused: [], known: [], ignored: [] };
    expect(undoActions('restore', ['a'], none)[0]).toEqual({ action: 'remove', keys: ['a'] });
  });
});

test.each([
  [0, 'en', 'today'],
  [1, 'en', 'tomorrow'],
  [12, 'en', 'in 12 days'],
  [13, 'en', 'in 13 days'],
  [14, 'en', 'in 2 weeks'],
  [40, 'en', 'in 6 weeks'],
  [60, 'en', 'in 2 months'],
  [100, 'es', 'dentro de 3 meses'],
  [365, 'ja', '1 年後'],
  [550, 'en', 'in 1.5 years'],
])('%i days from now in %s is "%s"', (days, locale, text) => {
  expect(plain(formatDueIn(days, locale))).toBe(text);
});

test.each([
  [-600, '10 min'],
  [1, '1 day'],
  [20, '20 days'],
  [75, '2.5 months'],
])('an answer that gave %i brings the card back after "%s"', (interval, text) => {
  expect(plain(formatInterval(interval, 'en'))).toBe(text);
});

test.each([
  [0, '0 sec'],
  [400, '1 sec'],
  [6_400, '6 sec'],
  [150_000, '3 min'],
  [5_400_000, '1.5 hr'],
])('%i ms are told as "%s"', (ms, text) => {
  expect(plain(formatTook(ms, 'en'))).toBe(text);
});
