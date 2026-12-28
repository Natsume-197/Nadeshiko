import { describe, expect, test } from 'vitest';
import { DAY, exportedCard, NOON, ownScene, reviewSchedule, RULES, scene, settings } from '../../test/study-fixtures';
import { kanjiNote } from './studyNoteType';
import { backupFile, csvFile, csvRow, type RowContext } from './studyFiles';

const context: RowContext = {
  preference: { order: ['es', 'en'], fallback: [], labels: 'en', tags: 'en' },
  mediaName: (media) => media.nameEn,
  origin: 'https://nadeshiko.test',
  rules: RULES,
};

/** The columns of the only row of a file, by name. */
function row(card: Parameters<typeof csvRow>[0]): Record<string, string> {
  const [names = '', values = ''] = csvFile([csvRow(card, context)])
    .slice(1)
    .split('\r\n');
  const cells = values.match(/("([^"]|"")*"|[^,]*)(,|$)/g) ?? [];
  return Object.fromEntries(
    names
      .split(',')
      .map((name, index) => [name, (cells[index] ?? '').replace(/,$/, '').replace(/^"|"$/g, '').replaceAll('""', '"')]),
  );
}

describe('the spreadsheet', () => {
  test('one row per word, with its scene, its state and its dates', () => {
    const card = exportedCard({ schedule: reviewSchedule({ dueAt: NOON + 2 * DAY, lapses: 1 }), note: 'a "quote"' });
    expect(row(card)).toEqual({
      word: '食べる',
      reading: 'たべる',
      meaning: 'comer / to eat | to live on <a salary>',
      note: 'a "quote"',
      sentence: '毎日パンを食べる',
      sentence_en: 'I eat bread every day.',
      sentence_es: 'Como pan todos los días.',
      sentence_translation: '',
      title: 'Bread & Co',
      episode: '1',
      time: '0:01:23',
      link: 'https://nadeshiko.test/sentence/scene-1',
      card: 'reading',
      status: 'review',
      next_review: '2026-03-12',
      interval_days: '5',
      reviews: '3',
      times_forgotten: '1',
      added: '2026-02-08',
    });
  });

  test('a writing note hides the spelling and meaning on the front', () => {
    const scene = {
      wordTokens: [0],
      segment: { textJa: { content: '学校です。', tokens: [{ b: 0, e: 2, s: '学校', d: '学校', r: 'ガッコウ' }] } },
    } as unknown as import('./study').StudyScene;
    const { fields } = kanjiNote(
      {
        character: '学校',
        readings: ['がっこう'],
        meanings: ['school'],
        skill: 'writing',
        parts: [],
        level: null,
        strokeCount: 0,
        strokes: [],
        numbers: [],
      },
      scene,
    );
    expect(fields[0]).toBe('<b>がっこう</b>です。');
    expect(fields[1]).toBe('<b>学校</b>です。');
    expect(fields[3]).toContain('school');
  });
  test('kanji exports retain the question direction and the dictionary hints', () => {
    const { content } = exportedCard();
    if (!content) throw new Error('Missing card');
    for (const skill of ['writing', 'recognition'] as const) {
      const kanji = {
        character: '雨',
        skill,
        meanings: ['rain'],
        readings: ['あめ'],
        level: null,
        strokeCount: 8,
        strokes: [],
        numbers: [],
      };
      const card = exportedCard({ key: `kanji:雨:${skill}`, word: '雨', content: { ...content, kanji } });
      expect(row(card)).toMatchObject({ word: '雨', reading: 'あめ', meaning: 'rain', card: skill });
      expect(kanjiNote(kanji).fields).toEqual(['雨', 'rain<br>あめ', skill === 'writing' ? '1' : '']);
    }
  });
  test('a card by ear says so, as its word may have another one', () => {
    expect(row(exportedCard({ key: '1358280:たべる:listening' }))).toMatchObject({ word: '食べる', card: 'listening' });
  });

  test('a paused word says so, and a new one has no date yet', () => {
    expect(row(exportedCard({ suspended: true })).status).toBe('paused');
    expect(row(exportedCard())).toMatchObject({ status: 'new', next_review: '' });
  });

  test('text a spreadsheet would run as a formula is kept as text', () => {
    const shown = scene();
    shown.segment.textJa.content = '=SUM(A1)';
    const { content } = exportedCard();
    const card = exportedCard({ meaning: '- ir', content: content && { ...content, scene: shown } });
    expect(row(card)).toMatchObject({ meaning: "'- ir", sentence: "'=SUM(A1)" });
  });

  test('what the reader brought is there with its translation, whatever language it is in', () => {
    const { content } = exportedCard();
    const card = exportedCard({ content: content && { ...content, scene: null, own: ownScene() } });
    expect(row(card)).toMatchObject({
      sentence: '猫はパンを食べた。',
      sentence_en: '',
      sentence_translation: 'The cat ate <the bread>.',
      link: '',
    });
  });

  test('a word without a scene leaves those columns empty', () => {
    const { content } = exportedCard();
    const card = exportedCard({ content: content && { ...content, scene: null } });
    expect(row(card)).toMatchObject({ word: '食べる', sentence: '', title: '', time: '', link: '' });
  });

  test('it starts with the mark that makes Excel read Japanese', () => {
    expect(csvFile([]).charCodeAt(0)).toBe(0xfeff);
  });
});

test('the backup holds the settings, the decks and every card with its history', () => {
  const decks = [{ name: 'Immersion', settings: { newPerDay: 5 }, sources: [{ kind: 'word_set', list: 'jlpt-n5' }] }];
  const card = exportedCard({ content: undefined });
  const file = backupFile({ cards: [], next: null, settings: settings(), decks }, [card], NOON);
  expect(JSON.parse(file)).toMatchObject({
    type: 'nadeshiko-study',
    version: 1,
    exportedAt: '2026-03-10T17:00:00.000Z',
    settings: { newPerDay: 10, timeZone: 'America/Bogota' },
    decks,
    cards: [{ key: '1358280:たべる:reading', reviews: [] }],
  });
});
