import { usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import { unpackText } from '@brigadasos/nadeshiko-shared/packText';
import { describe, expect, test, vi } from 'vitest';
import { type AskAnki, readLiveAnki } from './ankiLive';

const DAY = 86_400_000;
/** Noon of 10 March 2026 in Bogotá, the day number 400 of this collection. */
const NOW = Date.UTC(2026, 2, 10, 17);
const TODAY = 400;

interface Card {
  id: number;
  note: number;
  deck: string;
  ord?: number;
  /** The filtered deck that has it for now. */
  lentTo?: string;
  kind: string;
  fields: string[];
  type?: number;
  queue?: number;
  due?: number;
  interval?: number;
  log?: Array<Record<string, number>>;
}

const FIELDS: Record<string, string[]> = {
  Both: ['Word', 'Meaning'],
  Core: ['Word', 'Kana'],
  English: ['Front', 'Back'],
  Mined: ['Word', 'Sentence', 'SentenceAudio'],
};
/** The cards of the kinds of note that do not have only one. */
const TEMPLATES: Record<string, object> = {
  Both: {
    Read: { Front: '{{Word}}', Back: '{{FrontSide}}<img src="_seal.png">' },
    Recall: { Front: '{{Meaning}}', Back: '{{Word}}' },
  },
};
const review = (id: number, ease: number, ivl: number) => ({ id, ease, ivl, factor: 2500, time: 1500, type: 1 });
const CARDS: Card[] = [
  {
    id: 1,
    note: 11,
    deck: 'Japanese',
    kind: 'Core',
    fields: ['食べる', 'たべる'],
    type: 2,
    due: TODAY - 3,
    interval: 12,
    log: [review(NOW - 15 * DAY, 3, 12), review(NOW - 20 * DAY, 3, 5)],
  },
  // Lent to a filtered deck: its date is hidden.
  {
    id: 2,
    note: 12,
    deck: 'Japanese',
    lentTo: 'Held',
    kind: 'Core',
    fields: ['飲む', 'のむ'],
    type: 2,
    due: -100_000,
    interval: 30,
    // The answers before this one were deleted.
    log: [{ ...review(NOW - 10 * DAY, 3, 30), lastIvl: 12 }],
  },
  { id: 3, note: 13, deck: 'Japanese::Core', kind: 'Core', fields: ['見る', 'みる'], due: 7 },
  { id: 4, note: 14, deck: 'Other', kind: 'English', fields: ['dog', 'perro'], type: 2, due: TODAY, interval: 1 },
];

/** AnkiConnect's answers, with the searches that the reader makes. FSRS is on, off or not in that version yet. */
function anki({ knowsParts = true, cards = CARDS, fsrs = 'on' as 'on' | 'off' | 'none', preset = {} } = {}) {
  const asked: string[] = [];
  const matches = (card: Card, escaped: string): boolean => {
    const query = escaped.replaceAll('\\', '');
    const kinds = [...query.matchAll(/"note:([^"]+)"/g)].map((match) => match[1]);
    if (kinds.length > 0 && !kinds.includes(card.kind)) return false;
    const [, id, days] = /^cid:(\d+) prop:due>=(-?\d+)$/.exec(query) ?? [];
    if (id) return card.id === Number(id) && (card.due ?? 0) - TODAY >= Number(days);
    if (query === '-is:new') return Boolean(card.type);
    if (query === 'prop:s>0') {
      if (fsrs === 'none') throw new Error('invalid search');
      return fsrs === 'on' && Boolean(card.type);
    }
    if (query.endsWith(' is:new') && card.type) return false;
    if (query === 'deck:filtered') return Boolean(card.lentTo);
    const deck = /^"deck:([^"]+)" -"deck:\1::\*"/.exec(query)?.[1];
    return deck === undefined || card.deck === deck || card.lentTo === deck;
  };
  const answer = (action: string, params: Record<string, any>): unknown => {
    const found = cards.filter((card) => matches(card, params.query ?? ''));
    const named = (names: string[], values: string[]) =>
      Object.fromEntries(names.map((name, order) => [name, { value: values[order], order }]).reverse());
    switch (action) {
      case 'multi':
        return params.actions.map((each: any) => ({ result: answer(each.action, each.params), error: null }));
      case 'deckNames':
        return ['Default', 'Held', 'Japanese', 'Japanese::Core', 'Other'];
      case 'modelNames':
        return [...Object.keys(FIELDS), 'Unused'];
      case 'findNotes':
        return [...new Set(found.map((card) => card.note))];
      case 'findCards':
        return found.map((card) => card.id);
      case 'notesInfo':
        return params.notes.map((id: number) => {
          const card = cards.find(({ note }) => note === id) as Card;
          const fields = named(FIELDS[card.kind] ?? [], card.fields);
          return { noteId: id, modelName: card.kind, tags: ['N5', 'verb'], fields };
        });
      case 'modelTemplates':
        return TEMPLATES[params.modelName] ?? { 'Card 1': { Front: `{{${FIELDS[params.modelName]?.[0]}}}`, Back: '' } };
      case 'modelStyling':
        return { css: `.card { font-size: 20px } /* ${params.modelName} */` };
      case 'modelFieldFonts':
        if (!knowsParts) throw new Error('unsupported action');
        return { Word: { font: 'Noto', size: 32 } };
      case 'getMediaFilesNames':
        return ['_seal.png', 'a.mp3'];
      case 'cardsInfo':
        if (params.fields && !knowsParts) throw new Error("unexpected keyword argument 'fields'");
        return params.cards.map((id: number) => {
          const { type = 0, ...card } = cards.find((each) => each.id === id) as Card;
          return {
            cardId: id,
            note: card.note,
            modelName: card.kind,
            fields: named(FIELDS[card.kind] ?? [], card.fields),
            ord: card.ord ?? 0,
            type,
            queue: card.queue ?? type,
            due: card.due ?? 0,
            interval: card.interval ?? 0,
          };
        });
      case 'getReviewsOfCards':
        return Object.fromEntries(
          params.cards.map((id: number) => [id, cards.find((card) => card.id === id)?.log ?? []]),
        );
      case 'getDeckConfig':
        if (params.deck === 'Held') return { name: 'Held', dyn: 1 };
        return {
          dyn: false,
          mod: 1,
          desiredRetention: 0.87,
          new: { perDay: 7, delays: [1, 10] },
          lapse: { delays: [10] },
          ...preset,
        };
    }
    throw new Error(`nobody answers ${action}`);
  };
  const ask: AskAnki = async (action, params = {}) => {
    asked.push(action);
    return answer(action, params);
  };
  return { ask, asked };
}

const read = async (ask: AskAnki, progress = vi.fn()) => {
  vi.setSystemTime(NOW);
  const live = await readLiveAnki(ask, 'America/Bogota');
  const choice = { decks: ['Japanese', 'Japanese::Core'], fields: { Core: 'Word' }, meanings: {}, fresh: true };
  return { overview: live.overview, ...(await live.read(choice, progress)) };
};

describe('the Anki open on this computer', () => {
  test('says which decks it has, each note in its own', async () => {
    const { overview } = await read(anki().ask);
    expect(overview.decks).toEqual([
      { id: 'Japanese', name: 'Japanese', kinds: [{ kind: 'Core', notes: 2, fresh: 0, cards: 2, freshCards: 0 }] },
      {
        id: 'Japanese::Core',
        name: 'Japanese::Core',
        kinds: [{ kind: 'Core', notes: 1, fresh: 1, cards: 1, freshCards: 1 }],
      },
      { id: 'Other', name: 'Other', kinds: [{ kind: 'English', notes: 1, fresh: 0, cards: 1, freshCards: 0 }] },
    ]);
    expect(overview.kinds).toEqual([
      {
        id: 'Core',
        name: 'Core',
        fields: [
          { name: 'Word', examples: ['食べる', '飲む', '見る'] },
          { name: 'Kana', examples: ['たべる', 'のむ', 'みる'] },
        ],
        guess: 'Word',
        texts: [],
        meaning: null,
      },
      {
        id: 'English',
        name: 'English',
        fields: [],
        guess: null,
        texts: [
          { name: 'Front', examples: ['dog'] },
          { name: 'Back', examples: ['perro'] },
        ],
        meaning: null,
      },
    ]);
  });

  test('keeps a deck with every card lent out, and not the filtered one that has them', async () => {
    const lent = CARDS.map((card) => ({ ...card, lentTo: 'Held' }));
    const { overview } = await read(anki({ cards: lent }).ask);
    expect(overview.decks.map(({ name }) => name)).toEqual(['Japanese', 'Japanese::Core', 'Other']);
  });

  test('gives its cards with their dates, although it does not say which day today is', async () => {
    const { cards, settings } = await read(anki().ask);
    expect(cards).toEqual([
      {
        word: '食べる',
        reading: 'たべる',
        state: 'review',
        dueAt: NOW - 3 * DAY,
        days: 12,
        addedAt: NOW - 20 * DAY,
        reviews: [
          [NOW - 20 * DAY, 3, 1500, 5],
          [NOW - 15 * DAY, 3, 1500, 12],
        ],
        deck: 'Japanese',
      },
      {
        word: '飲む',
        reading: 'のむ',
        state: 'review',
        dueAt: NOW + 20 * DAY,
        days: 30,
        addedAt: NOW - 22 * DAY,
        reviews: [
          [NOW - 22 * DAY, 0, 0, 12],
          [NOW - 10 * DAY, 3, 1500, 30],
        ],
        deck: 'Japanese',
      },
      { word: '見る', reading: 'みる', state: 'new', deck: 'Japanese' },
    ]);
    expect(settings).toMatchObject({ retention: 0.87, newPerDay: 7, learningSteps: [1, 10], relearningSteps: [10] });
  });

  test('gives the FSRS that worked out their dates', async () => {
    const there = async (fsrs: 'on' | 'off' | 'none', preset: object, cards = CARDS) => {
      const { settings } = await read(anki({ fsrs, preset, cards }).ask);
      return [settings?.fsrs, settings?.weights?.length];
    };
    const [older, newer] = [{ fsrsParams6: usualWeights(6) }, { fsrsParams7: usualWeights(7) }];
    expect(await there('on', older)).toEqual([6, 21]);
    expect(await there('on', { ...older, ...newer })).toEqual([7, 34]);
    // Nobody has optimised it.
    expect(await there('on', { fsrsParams6: [] })).toEqual([6, undefined]);
    expect(await there('on', { fsrsParams6: [], fsrsParams7: [] })).toEqual([7, undefined]);
    // They stay there when it is turned off.
    expect(await there('off', older)).toEqual([undefined, undefined]);
    expect(await there('none', older)).toEqual([undefined, undefined]);
    // Without a card studied it does not show whether it is on.
    const fresh = CARDS.map(({ id, note, deck, kind, fields }) => ({ id, note, deck, kind, fields }));
    expect(await there('on', older, fresh)).toEqual([6, 21]);
    expect(await there('on', {}, fresh)).toEqual([undefined, undefined]);
  });

  test('gives them too with every date hidden', async () => {
    const paused = CARDS.map((card) => ({ ...card, queue: card.type === 2 ? -1 : 0 }));
    const { cards } = await read(anki({ cards: paused }).ask);
    expect(cards.map(({ dueAt }) => dueAt)).toEqual([NOW - 3 * DAY, NOW + 20 * DAY, undefined]);
  });

  test('names their pictures and sounds, whose size it does not say', async () => {
    const [card] = CARDS;
    const cards = [{ ...(card as Card), kind: 'Mined', fields: ['食べる', '猫が<b>食べる</b>。', '[sound:a.mp3]'] }];
    const live = await readLiveAnki(anki({ cards }).ask, 'America/Bogota');
    const found = await live.read(
      { decks: ['Japanese'], fields: { Mined: 'Word' }, meanings: {}, fresh: true },
      vi.fn(),
    );
    expect(found.cards[0]?.own).toEqual({ sentence: '猫が食べる。', marked: [2, 5], sound: ['a.mp3', 0] });
  });

  describe('with the cards as they look there', () => {
    const cards: Card[] = [
      { id: 1, note: 11, deck: 'Japanese', kind: 'Both', fields: ['食べる', 'eat [sound:a.mp3]'], type: 2, due: TODAY },
      { id: 2, note: 11, deck: 'Japanese', kind: 'Both', fields: ['食べる', 'eat [sound:a.mp3]'], ord: 1, due: 5 },
      { id: 3, note: 12, deck: 'Japanese', kind: 'English', fields: ['dog', 'perro'], due: 6 },
    ];
    const choice = { decks: ['Japanese'], asInAnki: true, fields: { Both: 'Word' }, meanings: {}, fresh: true };
    const unpacked = async (data = '') => JSON.parse((await unpackText(data)) || 'null');

    test('brings all of them, with its templates and what each note says', async () => {
      const { ask, asked } = anki({ cards });
      const live = await readLiveAnki(ask, 'America/Bogota');
      expect(live.overview.decks[0]?.kinds).toEqual([
        { kind: 'Both', notes: 1, fresh: 0, cards: 2, freshCards: 1 },
        { kind: 'English', notes: 1, fresh: 1, cards: 1, freshCards: 1 },
      ]);
      // What only the cards that look so need is not asked for until they are wanted.
      expect(asked).not.toContain('modelStyling');
      const { cards: found, types, noteOf } = await live.read(choice, vi.fn());
      expect(found.map(({ word, state, look }) => [word, state, look])).toEqual([
        ['食べる', 'review', { type: 0, note: 11, ord: 0, deck: 'Japanese' }],
        ['', 'new', { type: 0, note: 11, ord: 1, deck: 'Japanese' }],
        ['', 'new', { type: 1, note: 12, ord: 0, deck: 'Japanese' }],
      ]);
      expect(types?.map(({ name, files }) => [name, files])).toEqual([
        ['Both', [['_seal.png', 0]]],
        ['English', []],
      ]);
      expect(await unpacked(types?.[0]?.data)).toEqual({
        name: 'Both',
        isCloze: false,
        css: '.card { font-size: 20px } /* Both */',
        fields: [{ name: 'Word', font: 'Noto', size: 32 }, { name: 'Meaning' }],
        cards: [
          { name: 'Read', front: '{{Word}}', back: '{{FrontSide}}<img src="_seal.png">' },
          { name: 'Recall', front: '{{Meaning}}', back: '{{Word}}' },
        ],
      });
      const before = asked.filter((action) => action === 'notesInfo').length;
      const { data, ...note } = (await noteOf?.(11)) ?? {};
      expect(note).toEqual({ title: '食べる', files: [['a.mp3', 0]] });
      expect(await unpacked(data)).toEqual({ fields: ['食べる', 'eat [sound:a.mp3]'], tags: 'N5 verb' });
      expect(await noteOf?.(12)).toMatchObject({ title: 'dog' });
      // Both came together.
      expect(asked.filter((action) => action === 'notesInfo')).toHaveLength(before + 1);
    });

    test('goes without the letters of its fields, which an older version does not say', async () => {
      const live = await readLiveAnki(anki({ cards, knowsParts: false }).ask, 'America/Bogota');
      const { types } = await live.read(choice, vi.fn());
      expect((await unpacked(types?.[0]?.data)).fields).toEqual([{ name: 'Word' }, { name: 'Meaning' }]);
    });
  });

  test('works with a version that always says everything of a card', async () => {
    const older = anki({ knowsParts: false });
    expect((await read(older.ask)).cards).toHaveLength(3);
    expect(older.asked.filter((action) => action === 'cardsInfo')).toHaveLength(2);
  });

  test('says how far it is, up to the end', async () => {
    const progress = vi.fn();
    await read(anki().ask, progress);
    const shares = progress.mock.calls.map(([done, total]) => done / total);
    expect(shares).toEqual([...shares].sort((a, b) => a - b));
    expect(shares.at(-1)).toBe(1);
  });

  test('fails when Anki stops answering', async () => {
    const { ask } = anki();
    const cut: AskAnki = (action, params) =>
      action === 'getReviewsOfCards' ? Promise.reject(new Error('closed')) : ask(action, params);
    await expect(read(cut)).rejects.toThrow('closed');
  });

  test('does not take a search that failed for an empty deck', async () => {
    const { ask } = anki();
    const busy: AskAnki = async (action, params) => {
      const answers = await ask(action, params);
      if (action === 'multi') (answers as object[])[1] = { result: null, error: 'A collection operation is active.' };
      return answers;
    };
    await expect(read(busy)).rejects.toThrow('findNotes');
  });
});
