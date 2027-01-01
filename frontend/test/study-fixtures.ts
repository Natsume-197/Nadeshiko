import { DEFAULT_RULES, newSchedule, type StudyRules, type StudySchedule } from '@brigadasos/nadeshiko-shared/study';
import type { AnkiNoteType } from '@brigadasos/nadeshiko-shared/ankiTemplate';
import type { DictionaryWord } from '../app/utils/wordCard';
import {
  DEFAULT_SOURCE_OPTIONS,
  pointsFor,
  type StatsRange,
  type StudyLook,
} from '@brigadasos/nadeshiko-shared/studyApi';
import type { ImportedNoteType, NoteText } from '@brigadasos/nadeshiko-shared/studyImport';
import { USUAL_PACE } from '@brigadasos/nadeshiko-shared/studyPace';
import type { CardStats, StudyHistory, StudyStats, WordsKnown } from '../app/utils/studyStats';
import type {
  ExportedCard,
  OwnScene,
  StudyCard,
  StudyDeck,
  StudyScene,
  StudySettings,
  StudySource,
  StudySummary,
} from '../app/utils/study';

/** 10 March 2026, 12:00 in Bogotá. */
export const NOON = Date.parse('2026-03-10T17:00:00Z');
export const DAY = 86_400_000;

export const RULES: StudyRules = { ...DEFAULT_RULES, timeZone: 'America/Bogota', dayStartHour: 4 };

export function settings(overrides: Partial<StudySettings> = {}): StudySettings {
  return {
    newPerDay: 10,
    retention: 0.9,
    timeZone: 'America/Bogota',
    dayStartHour: 4,
    weights: null,
    weightsFrom: null,
    weightsAt: null,
    weightsReviews: 0,
    weightsLookedAt: null,
    started: true,
    ...overrides,
    options: {
      buttons: 2,
      front: 'word',
      frontReading: 'never',
      template: 'nadeshiko',
      picture: 'back',
      frontSound: 'none',
      backSound: 'scene',
      hideTranslation: false,
      pitch: true,
      rank: false,
      kanji: false,
      standing: false,
      dictionaries: null,
      textSize: 'normal',
      soundSpeed: 1,
      scenes: 'best',
      learningSteps: [10],
      relearningSteps: [10],
      learnAhead: 20,
      order: 'due',
      weekdayLoad: [1, 1, 1, 1, 1, 1, 1],
      maxReviews: 0,
      countFails: false,
      pausedWait: false,
      pauseNewAbove: 0,
      newPlace: 'mixed',
      slipAt: 6,
      slipPause: false,
      failsToday: 0,
      longestWait: 0,
      autoTimeZone: true,
      fsrs: 7,
      extraNew: null,
      catchUp: null,
      caughtUp: null,
      everything: null,
      reminder: null,
      autoFit: true,
      newOrder: 'list',
      own: true,
      waits: true,
      swipe: true,
      swipeMouse: false,
      swipeLeft: 'again',
      swipeRight: 'good',
      vibrate: false,
      clock: false,
      showAfter: 0,
      failUnshown: false,
      failAfter: 0,
      restEvery: 0,
      rounds: null,
      keys: {},
      calendar: true,
      forecast: true,
      profiles: [],
      introduced: true,
      ...overrides.options,
    },
  };
}

const nothingToday = () => ({ fresh: 0, learning: 0, due: 0, minutes: 0 });

export function studySource(overrides: Partial<StudySource> = {}): StudySource {
  return {
    id: 1,
    kind: 'word_set',
    active: true,
    list: 'jlpt-n5',
    words: { all: 700, total: 700, known: 0, mature: 100, young: 50, left: 550, out: 0 },
    options: { ...DEFAULT_SOURCE_OPTIONS },
    ...overrides,
  };
}

export function studyDeck(overrides: Partial<StudyDeck> = {}): StudyDeck {
  return {
    id: 1,
    name: 'JLPT N5',
    today: nothingToday(),
    cards: 150,
    known: 100,
    anki: null,
    looks: false,
    more: false,
    settings: {},
    sources: [studySource()],
    ...overrides,
  };
}

export function summary(overrides: Partial<StudySummary> = {}): StudySummary {
  return {
    day: 20_522,
    plus: true,
    counts: { due: 0, learning: 0, later: 0, canWait: 0, newLeft: 0, newDone: 0 },
    minutes: 0,
    pace: USUAL_PACE,
    behind: null,
    decks: [],
    today: { answers: 0, words: 0, seconds: 0 },
    saved: 0,
    more: false,
    newWait: null,
    extraLeft: 0,
    known: 0,
    tomorrow: { due: 0, fresh: 0 },
    ahead: 0,
    nextDueAt: null,
    cards: 0,
    since: null,
    ...overrides,
  };
}

/** The study day of `NOON`, a Tuesday. */
export const TODAY = 20_522;

/** As a browser that cannot make a text small packs it. */
const packed = (value: unknown) => `t${JSON.stringify(value)}`;

/** A kind of note of a deck that came in a file from Anki, with two cards for each note. */
export function noteType(overrides: Partial<AnkiNoteType> = {}): ImportedNoteType {
  const type: AnkiNoteType = {
    name: 'Mining',
    isCloze: false,
    css: '.card { color: teal }',
    fields: [{ name: 'Word' }, { name: 'Meaning' }, { name: 'Sound' }],
    cards: [
      { name: 'Card 1', front: '<b>{{Word}}</b>{{Sound}}', back: '{{FrontSide}}<hr id=answer>{{Meaning}}' },
      { name: 'Card 2', front: '{{Meaning}}', back: '{{Word}}' },
    ],
    ...overrides,
  };
  return { name: type.name, data: packed(type) };
}
/** How a card of `noteType` looked there, with what its note says. */
export function ankiLook(note: Partial<NoteText> = {}, overrides: Partial<StudyLook> = {}): StudyLook {
  const data = packed({ fields: ['食べる', 'to eat', ''], ...note });
  return { type: 1, note: 1_700_000_000_000, ord: 0, deck: 'Mining', data, pass: 'look.1', ...overrides };
}

/** Cards of every kind: two late, one of today and one of tomorrow among those that have a date. */
export function cardStats(overrides: Partial<CardStats> = {}): CardStats {
  return {
    day: TODAY,
    counts: { new: 4, learning: 2, relearning: 1, young: 30, mature: 60, known: 0, paused: 3, buried: 0 },
    due: [
      [-20, 2],
      [0, 10],
      [1, 6],
      [40, 82],
    ],
    load: 12,
    added: [
      [0, 5],
      [3, 7],
      [100, 88],
    ],
    intervals: [
      [1, 40],
      [20, 50],
      [400, 10],
    ],
    stability: [
      [2, 50],
      [60, 50],
    ],
    difficulty: Array.from({ length: 100 }, (_, percent) => (percent === 40 || percent === 90 ? 50 : 0)),
    recall: Array.from({ length: 100 }, (_, percent) => (percent === 80 || percent === 99 ? 50 : 0)),
    ...overrides,
  };
}

const NEVER = { asked: 0, remembered: 0 };
/** 400 days of study, 24 answers today. */
export function studyHistory(overrides: Partial<StudyHistory> = {}): StudyHistory {
  const month = { young: { asked: 100, remembered: 88 }, mature: { asked: 50, remembered: 47 } };
  return {
    day: TODAY,
    since: TODAY - 400,
    streak: 12,
    days: [
      [TODAY - 400, 900],
      [TODAY - 1, 100],
      [TODAY, 24],
    ],
    target: 0.9,
    memory: {
      today: { young: { asked: 6, remembered: 5 }, mature: { asked: 4, remembered: 4 } },
      yesterday: { young: NEVER, mature: NEVER },
      week: month,
      month,
      year: month,
      all: month,
    },
    today: {
      answers: 24,
      seconds: 360,
      again: 3,
      right: 4,
      kinds: { learning: 12, relearning: 2, young: 6, mature: 4 },
    },
    ...overrides,
  };
}

/** 20 answers in each day of the range, of half a minute each. */
export function studyStats(range: StatsRange = 30, overrides: Partial<StudyStats> = {}): StudyStats {
  const { span, points } = pointsFor(range === 'all' ? 401 : range);
  const kinds = { learning: 4 * span, relearning: span, young: 10 * span, mature: 5 * span };
  return {
    range,
    span,
    day: TODAY,
    studied: points * span,
    timed: { answers: 20 * points * span, minutes: 10 * points * span },
    points: Array.from({ length: points }, (_, i) => ({
      day: TODAY + 1 - (points - i) * span,
      answers: kinds,
      minutes: { learning: 2 * span, relearning: 0.5 * span, young: 5 * span, mature: 2.5 * span },
    })),
    hours: Array.from({ length: 24 }, (_, hour) => (hour === 21 ? [400, 360] : hour === 8 ? [200, 150] : [0, 0])),
    buttons: { learning: [15, 5, 70, 10], young: [12, 8, 70, 10], mature: [5, 5, 80, 10] },
    ...overrides,
  };
}

/** From `before` words, known at the start of the range, to `now`. */
export function wordsKnown(range: StatsRange = 30, [before, now] = [1000, 1230]): WordsKnown {
  const { span, points } = pointsFor(range === 'all' ? 401 : range);
  return {
    range,
    span,
    points: Array.from({ length: points + 1 }, (_, i) => ({
      day: TODAY - (points - i) * span,
      known: i === points ? now : before,
    })),
  };
}

const JMDICT_VERB = { category: 'partOfSpeech', code: 'v1', label: 'Ichidan verb' };

/** 食べる, with its accent and two meanings. */
export const TABERU: DictionaryWord = {
  id: '1358280',
  headword: '食べる',
  reading: 'タベル',
  common: true,
  furigana: [{ text: '食', ruby: 'た' }, { text: 'べる' }],
  pitch: [{ downstep: 2, audioUrl: 'https://cdn.test/pitch/taberu-2.opus' }],
  entries: [
    {
      dictionary: 'jmdict',
      senses: [
        {
          definitions: [
            { lang: 'en', text: 'to eat' },
            { lang: 'es', text: 'comer' },
          ],
          tags: [JMDICT_VERB],
        },
        { definitions: [{ lang: 'en', text: 'to live on <a salary>' }], tags: [JMDICT_VERB] },
      ],
    },
  ],
};

const token = (s: string, b: number, extra: Record<string, unknown> = {}) => ({
  s,
  d: s,
  r: '',
  b,
  e: b + s.length,
  p: '名詞',
  ...extra,
});

/** 「毎日パンを食べる」, said 83 seconds into the first episode. */
export function scene(publicId = 'scene-1', overrides: Record<string, unknown> = {}): StudyScene {
  return {
    segment: {
      publicId,
      episode: 1,
      episodeTitle: null,
      startTimeMs: 83_000,
      endTimeMs: 85_000,
      urls: { imageUrl: `https://cdn.test/${publicId}.webp`, audioUrl: `https://cdn.test/${publicId}.mp3` },
      textJa: {
        content: '毎日パンを食べる',
        tokens: [
          token('毎日', 0, { f: [{ t: '毎日', r: 'まいにち' }] }),
          token('パン', 2),
          token('を', 4),
          token('食べる', 5, { f: [{ t: '食', r: 'た' }, { t: 'べる' }] }),
        ],
      },
      textEn: { content: 'I eat bread every day.', highlight: null },
      textEs: { content: 'Como pan todos los días.', highlight: null },
      ...overrides,
    },
    media: {
      publicId: 'show-1',
      nameEn: 'Bread & Co',
      nameJa: 'パン',
      nameRomaji: 'Pan',
      category: 'ANIME',
      airingFormat: 'TV',
      episodeCount: 12,
    },
    wordTokens: [3],
    unknown: 0,
  } as unknown as StudyScene;
}

/** 「猫はパンを食べた。」, that a card for 食べる brought from Anki with its picture and its sound. */
export function ownScene(overrides: Partial<OwnScene> = {}): OwnScene {
  return {
    sentence: {
      content: '猫はパンを食べた。',
      tokens: [
        token('猫', 0, { f: [{ t: '猫', r: 'ねこ' }] }),
        token('は', 1),
        token('パン', 2),
        token('を', 4),
        token('食べた', 5, { f: [{ t: '食', r: 'た' }, { t: 'べた' }] }),
        token('。', 8),
      ] as NonNullable<OwnScene['sentence']>['tokens'],
      wordTokens: [4],
    },
    translation: 'The cat ate <the bread>.',
    picture: '/d/own.v1.pass/picture-1.jpg',
    sound: '/d/own.v1.pass/sound-1.mp3',
    ...overrides,
  };
}
/** The same card as `studyCard`, showing what it brought and not a scene of ours. */
export const cardOfTheirs = (overrides: Partial<StudyCard> = {}): StudyCard =>
  studyCard(undefined, { scene: null, own: ownScene(), wordSound: '/d/own.v1.pass/word-1.ogg', ...overrides });

export function schedule(overrides: Partial<StudySchedule> = {}): StudySchedule {
  return { ...newSchedule(NOON), ...overrides };
}

/** A card with this many days already earned, due at noon today. */
export const reviewSchedule = (overrides: Partial<StudySchedule> = {}): StudySchedule =>
  schedule({
    state: 'review',
    stability: 5,
    difficulty: 5,
    intervalDays: 5,
    lastReviewAt: NOON - 5 * DAY,
    dueAt: NOON,
    reps: 3,
    ...overrides,
  });

export function studyCard(key = '1358280:たべる:reading', overrides: Partial<StudyCard> = {}): StudyCard {
  return {
    key,
    schedule: schedule(),
    word: TABERU,
    scene: scene(),
    deck: 1,
    source: null,
    ambiguous: false,
    pinned: false,
    meaning: null,
    note: null,
    slipping: false,
    failed: 0,
    ...overrides,
  };
}

export function exportedCard(overrides: Partial<ExportedCard> = {}): ExportedCard {
  const { word, scene: shown, ambiguous } = studyCard();
  return {
    key: '1358280:たべる:reading',
    word: '食べる',
    deck: 'Immersion',
    schedule: schedule(),
    suspended: false,
    addedAt: NOON - 30 * DAY,
    addedFrom: 'list',
    segment: null,
    pinned: false,
    meaning: null,
    note: null,
    reviews: [],
    content: { word, scene: shown, ambiguous },
    ...overrides,
  };
}
