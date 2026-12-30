import { CARD_TEMPLATES } from '#shared/utils/cardTemplates';
import { studyDayIso, studyDayOf, studyDayStart, offsetAt } from '@brigadasos/nadeshiko-shared/studyDay';
import type { StudyRules } from '@brigadasos/nadeshiko-shared/study';
import type { ImportedNoteType } from '@brigadasos/nadeshiko-shared/studyImport';
import { isMobileBrowser } from '~/utils/ankiAddress';
import { ankiPackage, loadSqlite, type AnkiNote } from '~/utils/ankiPackage';
import { handleApiError } from '~/utils/apiError';
import { download } from '~/utils/episodeExport';
import { posthog } from '~/utils/posthogClient';
import { type ExportedCard, isOfNoWord, studyApi, type StudyExportPage, type StudySettings } from '~/utils/study';
import { faceFiles, type FaceCard, type FaceFile } from '~/utils/studyCardFace';
import { ankiCard, ankiReviews, ankiWeights, firstStudyDay, isByEar, noteGuid } from '~/utils/studyDeck';
import { backupFile, csvFile, csvRow } from '~/utils/studyFiles';
import { asksWith, kanjiNote, type CardFront } from '~/utils/studyNoteType';
import { templateFields } from '~/utils/studyTemplate';
import type { ZipEntry } from '~/utils/zip';
import { eachOf } from '@brigadasos/nadeshiko-shared/eachOf';
import { glossLanguageFor } from '~/utils/wordCard';

export type StudyFile = 'anki' | 'csv' | 'json';

/** What one Anki file holds, for the device to make it and import it: words, and bytes of pictures and sounds. */
const MOST = {
  phone: { words: 480, bytes: 100_000_000 },
  computer: { words: 4_800, bytes: 500_000_000 },
};
const mostPerFile = () => MOST[isMobileBrowser(navigator.userAgent) ? 'phone' : 'computer'];
/** A picture and a line of dialogue, on average. */
const BYTES_PER_WORD = 140_000;

/** About how much a deck of so many words weighs, `own` being what the reader brought, and in how many files it goes. */
export function ankiSize(words: number, own: number): { bytes: number; files: number } {
  const most = mostPerFile();
  const bytes = Math.max(words * BYTES_PER_WORD, own);
  return { bytes, files: Math.ceil(Math.max(words / most.words, bytes / most.bytes)) };
}

const DOWNLOADS_AT_ONCE = 8;

/** Fixed for good, so that every part and every later export lands in the same deck. */
const DECK_ID = 1797897600002;
const PRESET_ID = 1797897600003;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The file's bytes, or null when it cannot be had after a second try. */
async function fetchFile(url: string, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer> | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await wait(700);
    try {
      const response = await fetch(url, { signal });
      if (response.ok) return new Uint8Array(await response.arrayBuffer());
      if (response.status === 404) return null;
    } catch (error) {
      if (signal.aborted) throw error;
    }
  }
  return null;
}

/** Builds the reader's files in the browser: a deck for Anki, a spreadsheet and a backup. */
export function useStudyExport() {
  const { locale } = useI18n();
  const { faceContext, cardTags } = useStudyFace();
  const notes = useNadeshikoNotes();
  const { templateOf, load, folder } = useCardTemplates();

  const working = ref<StudyFile | null>(null);
  /** The file that was just saved, until another one starts. */
  const ready = ref<StudyFile | null>(null);
  /** The one that could not be made, until another one starts. */
  const failed = ref<StudyFile | null>(null);
  const words = ref(0);
  const total = ref(0);
  /** Pictures and sounds that could not be downloaded, for the last Anki file. */
  const missing = ref(0);
  /** Cards that are of no word, which have no card of ours to go into that file. */
  const left = ref(0);
  let stop: AbortController | null = null;

  /** Every page of the reader's cards, with what the file needs of them. */
  async function* pages(of: 'content' | 'looks', signal: AbortSignal): AsyncGenerator<StudyExportPage> {
    let after: string | null = '0';
    while (after !== null) {
      const page: StudyExportPage = await studyApi.exportPage(after, of, glossLanguageFor(locale.value), signal);
      signal.throwIfAborted();
      if (page.total !== undefined) total.value = page.total;
      yield page;
      after = page.next;
    }
  }

  async function saveCsv(signal: AbortSignal, name: (rules: StudyRules) => string): Promise<void> {
    const rows: string[] = [];
    let rules: StudyRules | undefined;
    for await (const page of pages('content', signal)) {
      rules ??= page.rules as StudyRules;
      const context = { ...faceContext(false), rules };
      rows.push(...page.cards.map((card) => csvRow(card, context)));
      words.value += page.cards.length;
    }
    download(`${name(rules as StudyRules)}.csv`, csvFile(rows), 'text/csv;charset=utf-8');
  }

  async function saveBackup(signal: AbortSignal, name: (rules: StudyRules) => string): Promise<void> {
    const cards: ExportedCard[] = [];
    let first: StudyExportPage | undefined;
    for await (const page of pages('looks', signal)) {
      first ??= page;
      cards.push(...page.cards);
      words.value += page.cards.length;
    }
    if (!first) return;
    const types = new Map<number, ImportedNoteType>();
    for (const type of new Set(cards.flatMap(({ look }) => look?.type ?? []))) {
      types.set(type, await studyApi.noteType(type));
      signal.throwIfAborted();
    }
    download(
      `${name(first.rules as StudyRules)}.json`,
      backupFile(first, cards, Date.now(), types),
      'application/json',
    );
  }

  /** Downloads these files, a few at a time. */
  async function fetchFiles(files: readonly FaceFile[], media: Map<string, ZipEntry>, signal: AbortSignal) {
    const wanted = [...new Map(files.map((file) => [file.name, file])).values()].filter(
      (file) => !media.has(file.name),
    );
    await eachOf(wanted, DOWNLOADS_AT_ONCE, async (file) => {
      const data = await fetchFile(file.url, signal);
      if (data) media.set(file.name, { name: file.name, data });
      else missing.value += 1;
    });
  }

  const cardFiles = (card: FaceCard): FaceFile[] => {
    const { picture, sound, word, words: recordings } = faceFiles(card);
    return [picture, sound, word, ...recordings].filter((file) => file !== null);
  };

  /** How the cards look in Anki: as they look here, in the template the reader studies with. */
  async function lookOf(options: StudySettings['options'], signal: AbortSignal) {
    const { front, hideTranslation, template } = options;
    const ours = { noteType: notes.noteType(options), fields: notes.fields };
    const id = templateOf(template);
    if (!id) return { ...ours, ours, front, files: [], notices: [], about: '' };
    const context = faceContext(hideTranslation);
    const original = await load(id, true);
    signal.throwIfAborted();
    const { name, version, license, project } = CARD_TEMPLATES[id];
    const fields = (card: FaceCard, asks: CardFront, place: (file: FaceFile) => string | null) => {
      const values = templateFields(id, card, context, asks, place);
      return original.fields.map((field) => values.get(field) ?? '');
    };
    return {
      noteType: { ...original, borrowed: true },
      fields,
      ours,
      front,
      files: (original.files ?? []).map((file) => ({ name: file, url: folder(id) + file })),
      // Anki keeps the files whose name starts like this, although no card shows them.
      notices: [{ name: `_${id}_LICENSE.txt`, data: new TextEncoder().encode(original.license) }],
      about: `${name} ${version} · ${license} · ${project}`,
    };
  }

  async function saveAnki(signal: AbortSignal, name: (rules: StudyRules) => string): Promise<void> {
    const sqlite = loadSqlite();
    const now = Date.now();
    const most = mostPerFile();
    const settings: { all?: StudySettings; rules?: StudyRules; look?: Awaited<ReturnType<typeof lookOf>> } = {};
    let batch: ExportedCard[] = [];
    let media = new Map<string, ZipEntry>();
    let files = 0;
    let position = 0;

    const save = async (last: boolean) => {
      if (files === 0 && batch.length === 0) return;
      const rules = settings.rules as StudyRules;
      const look = settings.look as NonNullable<typeof settings.look>;
      const place = ({ name: file }: FaceFile) => (media.has(file) ? file : null);
      const firstDay = firstStudyDay(batch, rules, now);
      const startsAt = studyDayStart(firstDay, rules.timeZone, rules.dayStartHour);
      const made = batch.map((card): AnkiNote => {
        const content = card.content as NonNullable<ExportedCard['content']>;
        const asks = asksWith(look.front, content.ambiguous);
        const face = { ...content, meaning: card.meaning, note: card.note };
        if (card.schedule.state === 'new') position += 1;
        return {
          guid: noteGuid(card.key),
          addedAt: card.addedAt,
          // As on the site, a card by ear has our look whatever the reader chose for the rest.
          ...(content.kanji
            ? kanjiNote(content.kanji, content.scene)
            : isByEar(card)
              ? { noteType: look.ours.noteType, fields: look.ours.fields(face, 'sound', place) }
              : { fields: look.fields(face, asks, place) }),
          tags: cardTags(content),
          card: ankiCard(card, rules, firstDay, position),
          reviews: ankiReviews(card, rules),
        };
      });
      const file = await ankiPackage(await sqlite, {
        deck: { id: DECK_ID, name: 'Nadeshiko', about: look.about },
        preset: {
          id: PRESET_ID,
          name: 'Nadeshiko',
          retention: rules.retention,
          weights: ankiWeights(rules),
          learningSteps: rules.learningSteps,
          relearningSteps: rules.relearningSteps,
          newPerDay: (settings.all as StudySettings).newPerDay,
          maxIntervalDays: rules.maxIntervalDays,
          weekdayLoad: rules.weekdayLoad,
        },
        noteType: look.noteType,
        notes: made,
        media: [...look.notices, ...media.values()],
        firstDay: {
          startsAt,
          minutesWest: 0 - offsetAt(startsAt, rules.timeZone) / 60_000,
          dayStartHour: rules.dayStartHour,
        },
        now,
      });
      signal.throwIfAborted();
      files += 1;
      download(`${name(rules)}${last && files === 1 ? '' : `-${files}`}.apkg`, file, 'application/octet-stream');
      batch = [];
      media = new Map();
    };

    for await (const page of pages('content', signal)) {
      settings.all ??= page.settings;
      settings.rules ??= page.rules;
      if (!settings.look) {
        settings.look = await lookOf((settings.all as StudySettings).options, signal);
        // Anki keeps them with the first file; the others would only repeat them.
        await fetchFiles(settings.look.files, media, signal);
        if (missing.value > 0) throw new Error('A file of the card design is missing: its cards could be blank');
      }
      const cards = page.cards.filter((card) => card.content);
      const faces = cards
        .filter((card) => !card.content?.kanji)
        .map((card) => ({
          ...(card.content as NonNullable<ExportedCard['content']>),
          meaning: null,
          note: null,
        }));
      await fetchFiles(faces.flatMap(cardFiles), media, signal);
      batch.push(...cards);
      words.value += page.cards.length;
      left.value += page.cards.filter(isOfNoWord).length;
      const bytes = [...media.values()].reduce((sum, { data }) => sum + data.length, 0);
      if (batch.length >= most.words || bytes >= most.bytes || page.next === null) await save(page.next === null);
    }
  }

  async function save(kind: StudyFile): Promise<void> {
    if (working.value) return;
    const abort = new AbortController();
    stop = abort;
    working.value = kind;
    ready.value = null;
    failed.value = null;
    words.value = 0;
    total.value = 0;
    missing.value = 0;
    left.value = 0;
    const name = (rules: StudyRules) =>
      `nadeshiko-${studyDayIso(studyDayOf(Date.now(), rules.timeZone, rules.dayStartHour))}`;
    try {
      if (kind === 'anki') await saveAnki(abort.signal, name);
      else if (kind === 'csv') await saveCsv(abort.signal, name);
      else await saveBackup(abort.signal, name);
      ready.value = kind;
      posthog.capture('study_exported', { format: kind, words: words.value, missing_files: missing.value });
    } catch (error) {
      if (!abort.signal.aborted) {
        failed.value = kind;
        handleApiError('study:export-failed', error, { toastKey: false });
      }
    } finally {
      if (stop === abort) stop = null;
      working.value = null;
    }
  }

  const cancel = () => stop?.abort();
  onScopeDispose(cancel);

  return { working, ready, failed, words, total, missing, left, save, cancel };
}
