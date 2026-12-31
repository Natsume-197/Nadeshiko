// @vitest-environment happy-dom
import type { AnkiDeckSession } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ankiDeckServer, deckCard, deckView } from '../../test/anki-deck-server';
import { fetchFrom } from '../../test/fetch-from';
import { NOON, studyCard } from '../../test/study-fixtures';
import {
  type DeckAnswer,
  type DeckCard,
  deckCards,
  deckDays,
  deckOutbox,
  deckPictures,
  deckSide,
  deckSound,
  deckSounds,
  framedOf,
} from './ankiDeck';
import { deliver } from './studyQueue';

vi.mock('~/utils/reportError', () => ({ reportError: vi.fn() }));

const card = (over: Partial<DeckCard> = {}): DeckCard => {
  const { id, style, rules, ...drawn } = deckCard(1);
  return {
    ...drawn,
    key: '1',
    styles: '',
    rules: {} as DeckCard['rules'],
    folder: 'https://cards.test/d/pass/',
    ...over,
  };
};
const html = (over: Partial<DeckCard>, isBack = false) => deckSide(card(over), isBack).html;

describe('a side of a card', () => {
  test('is what Anki drew, with its styles and its classes', () => {
    const drawn = card({ styles: '<style>.card { color: teal }</style>', bodyClass: 'card card2' });
    expect(deckSide(drawn, false)).toEqual({
      html: '<style>.card { color: teal }</style><b>front 1</b>',
      bodyClass: 'card card2',
      back: false,
      isOwn: true,
    });
    expect(deckSide(drawn, true)).toMatchObject({ html: expect.stringContaining('back 1'), back: true });
  });

  test('has a button for each of its sounds, and nothing for the voices that only Anki has', () => {
    const drawn = {
      front: '猫 [anki:play:q:0][anki:play:q:1]',
      back: '猫 [anki:play:q:0][anki:play:a:0]',
      sounds: { front: ['猫.mp3', null], back: ['a.mp3'] },
    };
    expect(html(drawn)?.match(/play:\w:\d/g)).toEqual(['play:q:0']);
    expect(html(drawn)).not.toContain('[anki');
    expect(html(drawn, true)?.match(/play:\w:\d/g)).toEqual(['play:q:0', 'play:a:0']);
  });

  test('asks for nothing to be typed', () => {
    expect(html({ front: 'cat [[type:Back]]' })).toBe('cat ');
    expect(html({ front: 'cat [[type:cloze:Back]]?' })).toBe('cat ?');
  });

  test('does not take what a card says for a pattern', () => {
    expect(html({ front: "$& $1 $' [anki:play:q:0]", sounds: { front: ['a.mp3'], back: [] } })).toContain(
      "$& $1 $' <a",
    );
  });

  test.each([
    ['open brackets', '[[type:'.repeat(500_000)],
    ['open sounds', '[anki:play:q:'.repeat(300_000)],
    ['open pictures', "<img src='".repeat(400_000)],
    ['a picture that never ends', `<img ${'src '.repeat(1_000_000)}`],
  ])('is ready at once with megabytes of %s', (_name, front) => {
    const before = performance.now();
    deckSide(card({ front }), false);
    deckPictures(card({ front }));
    expect(performance.now() - before).toBeLessThan(500);
  });
});

test('its sounds are next to it, whatever they are called', () => {
  const drawn = card({ sounds: { front: ['100% 猫#1?.mp3', null], back: ['b.mp3'] } });
  const first = 'https://cards.test/d/pass/100%25%20%E7%8C%AB%231%3F.mp3';
  expect(deckSound(drawn, 'q', 0)).toBe(first);
  expect(deckSound(drawn, 'q', 1)).toBeNull();
  expect(deckSound(drawn, 'a', 7)).toBeNull();
  expect(deckSounds(drawn, 'q')).toEqual([first]);
  expect(deckSounds(drawn, 'a')).toEqual(['https://cards.test/d/pass/b.mp3']);
});

test('its pictures are the ones next to it', () => {
  const front = `<img src="escena%20%231.webp"><IMG class=x src=b.png><img alt='a > b' src='c&amp;d.png'>`;
  const back = `<img src="data:image/png;base64,AA"><img src="https://example.org/a.png"><img src=//x.org/a.png><img data-src="no.png">`;
  expect(deckPictures(card({ front, back }))).toEqual(['escena%20%231.webp', 'b.png']);
});

test('what goes in the frame is one of these cards, or one of here that is drawn as it was there', () => {
  const theirs = card();
  expect(framedOf(theirs)).toBe(theirs);
  expect(framedOf(studyCard())).toBeNull();
  const { key: _, rules, schedule, deck, ...drawn } = theirs;
  const mine = studyCard(undefined, { drawn });
  expect(framedOf(mine)).toEqual({ ...drawn, key: mine.key, schedule: mine.schedule });
});

describe('a session', () => {
  const session = (over: Partial<AnkiDeckSession>): AnkiDeckSession => ({
    cards: [deckCard(5, { style: 'x', pass: 'abc' })],
    more: 0,
    moreByKind: { fresh: 0, learning: 0, reviews: 0 },
    done: 0,
    counts: deckView().counts,
    rules: [card().rules],
    styles: { x: 'p {}' },
    ready: true,
    now: NOON,
    ...over,
  });

  test('gives each card its styles, its rules and its folder', () => {
    // One whose rules are missing could not be given a date.
    const cards = [deckCard(5, { style: 'x', pass: 'abc' }), deckCard(6, { rules: 9 })];
    expect(deckCards(session({ cards }), 'https://cards.test')).toEqual([
      expect.objectContaining({ key: '5', styles: '<style>p {}</style>', folder: 'https://cards.test/d/abc/' }),
    ]);
  });

  test('gives Senren the fonts and the icons of the site instead of its own 22 MB', () => {
    // As its authors write them.
    const face = (family: string, file: string) =>
      `@font-face {\n  font-family: ${family};\n  src: url("${file}");\n}\n\n`;
    const x =
      face('klee', '_KleeOne-SemiBold.ttf') +
      face('notosansjp', '_NotoSansJP.ttf') +
      face('mine', '_NotoSansJP.ttf') +
      face('notoserifjp', '_NotoSerifJP.ttf') +
      '.word { font-family: klee }';
    const icons =
      '<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0-beta3/css/all.min.css">';
    const [senren] = deckCards(session({ cards: [deckCard(5, { style: 'x', front: icons })], styles: { x } }), '');
    const drawn = deckSide(senren as DeckCard, false).html;
    expect(drawn?.replace(/\s+/g, ' ')).toBe(
      '<link rel="stylesheet" href="/t/senren/5.1.0-1/site.css">' +
        '<style> @font-face { font-family: mine; src: url("_NotoSansJP.ttf"); } .word { font-family: klee }</style>' +
        '<link rel="stylesheet" href="/t/senren/5.1.0-1/font-awesome/css/all.min.css">',
    );
  });
});

describe('answers that wait on the device', () => {
  const answer = (clientId: string, key = '1'): DeckAnswer => ({
    clientId,
    key,
    deck: 1,
    rating: 3,
    reviewedAt: NOON,
    durationMs: 1000,
    interval: 4,
  });
  let server: ReturnType<typeof ankiDeckServer>;
  beforeEach(() => {
    localStorage.clear();
    server = ankiDeckServer(deckView(), [deckCard(1)]);
    vi.stubGlobal('$fetch', fetchFrom(server));
  });

  test('go to the deck with the number of their card, and are kept apart from any other answer', async () => {
    const outbox = deckOutbox(7);
    outbox.add(answer('a'));
    expect(Object.keys(localStorage).filter((key) => key.includes('outbox'))).toEqual(['nd-anki-deck-outbox:7:a']);
    await deliver(outbox);
    expect(server.answers).toEqual([
      { clientId: 'a', deck: 1, card: 1, rating: 3, reviewedAt: NOON, durationMs: 1000, interval: 4 },
    ]);
    // Left from another day: nobody is about to take it back.
    expect(server.seen.at(-1)?.body).toMatchObject({ done: true, reader: 7 });
    expect(deckOutbox(7).size).toBe(0);
  });

  test('one that Anki has already stays there, without holding back the others', async () => {
    const taken = vi.fn();
    const outbox = deckOutbox(7, { taken });
    outbox.add(answer('a'));
    await deliver(outbox);
    server.taken.add('a');
    outbox.undo('a');
    outbox.add(answer('b'));
    await deliver(outbox);
    expect(taken).toHaveBeenCalledExactlyOnceWith('a');
    expect(server.answers.map(({ clientId }) => clientId)).toEqual(['a', 'b']);
    expect(outbox.size).toBe(0);
  });

  test('without a deck they are forgotten, and the page is told', async () => {
    const gone = vi.fn();
    server.deck = null;
    const outbox = deckOutbox(7, { gone });
    outbox.add(answer('a'));
    await deliver(outbox);
    expect(gone).toHaveBeenCalledOnce();
    expect(outbox.size).toBe(0);
  });

  test('stay when the server is not there', async () => {
    server.fails = () => 503;
    const outbox = deckOutbox(7);
    outbox.add(answer('a'));
    await expect(deliver(outbox)).rejects.toThrow('503');
    expect(deckOutbox(7).size).toBe(1);
  });
});

describe('the days that are here', () => {
  // Local time: the days go by the reader's own clock.
  const at = (day: number, hour: number) => new Date(2026, 2, day, hour).getTime();

  test.each([
    ['2026-03-16', at(10, 12), 7],
    ['2026-03-11', at(10, 12), 2],
    ['2026-03-10', at(10, 23), 1],
    // After midnight, Anki is still on the day before.
    ['2026-03-10', at(11, 2), 1],
    ['2026-03-11', at(11, 2), 2],
  ])('until %s are counted with today', (until, now, days) => {
    expect(deckDays(until, now)).toBe(days);
  });
});
