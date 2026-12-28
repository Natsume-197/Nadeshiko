import { studyDayIso, studyDayOf } from '@brigadasos/nadeshiko-shared/studyDay';
import type { StudyRules } from '@brigadasos/nadeshiko-shared/study';
import { csvCell } from '~/utils/episodeExport';
import { formatMs } from '~/utils/misc';
import { buildSentencePath } from '~/utils/routes';
import type { ExportedCard, StudyExportPage } from '~/utils/study';
import { wordReading } from '~/utils/studyCardFace';
import { parseStudyCardKey } from '@brigadasos/nadeshiko-shared/study';
import { cardSenses, type GlossPreference } from '~/utils/wordCard';

/** What the reader studies as a spreadsheet and as a backup. */

/** The column names stay in English whatever the site's language, so a script reads any export. */
const COLUMNS = [
  'word',
  'reading',
  'meaning',
  'note',
  'sentence',
  'sentence_en',
  'sentence_es',
  'sentence_translation',
  'title',
  'episode',
  'time',
  'link',
  'card',
  'status',
  'next_review',
  'interval_days',
  'reviews',
  'times_forgotten',
  'added',
] as const;

/** Text a spreadsheet would run as a formula gets a leading quote: subtitles often start with a dash. */
function cell(value: string | number | null | undefined): string {
  const text = value ?? null;
  return csvCell(typeof text === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text);
}

export interface RowContext {
  preference: GlossPreference;
  mediaName: (media: { nameEn: string; nameJa: string; nameRomaji: string }) => string;
  origin: string;
  rules: StudyRules;
}

function meaningText(card: ExportedCard, preference: GlossPreference): string {
  if (card.meaning) return card.meaning;
  return cardSenses(card.content?.word ?? null, preference)
    .map((sense) => sense.glosses.map((gloss) => gloss.text).join(' / '))
    .join(' | ');
}

export function csvRow(card: ExportedCard, { preference, mediaName, origin, rules }: RowContext): string {
  const { schedule, content } = card;
  const scene = content?.scene ?? null;
  const own = content?.own;
  const day = (ms: number) => studyDayIso(studyDayOf(ms, rules.timeZone, rules.dayStartHour));
  const row: Record<(typeof COLUMNS)[number], string | number | null | undefined> = {
    word: card.word,
    reading: content?.kanji?.readings.join(' / ') ?? (content && wordReading(content.word)),
    meaning: content?.kanji?.meanings.join(' / ') ?? meaningText(card, preference),
    note: card.note,
    sentence: own ? own.sentence?.content : scene?.segment.textJa.content,
    sentence_en: scene?.segment.textEn?.content,
    sentence_es: scene?.segment.textEs?.content,
    // The one the reader brought, which says nowhere its language.
    sentence_translation: own?.translation,
    title: scene && mediaName(scene.media),
    episode: scene?.segment.episode,
    time: scene && formatMs(scene.segment.startTimeMs),
    link: scene && `${origin}${buildSentencePath(scene.segment.publicId)}`,
    card: parseStudyCardKey(card.key)?.kind ?? 'reading',
    status: card.suspended ? 'paused' : schedule.state,
    next_review: schedule.state === 'new' ? null : day(schedule.dueAt),
    interval_days: schedule.intervalDays,
    reviews: schedule.reps,
    times_forgotten: schedule.lapses,
    added: day(card.addedAt),
  };
  return COLUMNS.map((column) => cell(row[column])).join(',');
}

/** The mark at the start makes Excel read the Japanese as UTF-8. */
export function csvFile(rows: readonly string[]): string {
  return `\ufeff${[COLUMNS.join(','), ...rows].join('\r\n')}\r\n`;
}

/** Everything of the reader's study, to keep it or bring it back. */
export function backupFile(first: StudyExportPage, cards: readonly ExportedCard[], now: number): string {
  const { settings, decks } = first;
  return JSON.stringify({
    type: 'nadeshiko-study',
    version: 1,
    exportedAt: new Date(now).toISOString(),
    settings,
    decks,
    cards,
  });
}
