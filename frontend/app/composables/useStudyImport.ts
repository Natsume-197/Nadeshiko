import type { ImportSource, ImportStart, StudyImport } from '@brigadasos/nadeshiko-shared/studyImport';
import { useIntervalFn } from '@vueuse/core';
import { apiErrorStatus, handleApiError } from '~/utils/apiError';
import { posthog } from '~/utils/posthogClient';
import { deviceTimeZone } from '~/utils/study';
import type { AnkiChoice, AnkiOverview } from '~/utils/studyImport/anki';
import type { AskAnki } from '~/utils/studyImport/ankiLive';
import { AnkiRefusedError, type AnkiRefusal, isBlockedByBrowser } from '~/utils/studyImport/ankiRefusal';
import { importApi, importSteps, isAtWork, undoImport } from '~/utils/studyImport/api';
import { type FileProblem, isRecord, UnusableFileError } from '~/utils/studyImport/cards';
import type { ReadSummary } from '~/utils/studyImport/openFile';
import { openFile, openLiveAnki, type OtherApp } from '~/utils/studyImport/reading';

/** What this page is doing. Once the server has the cards, the import's own status says how it goes. */
export type ImportWork = 'file' | 'anki' | 'choosing' | 'cards' | 'sending';
/** Why it stopped: the file, their Anki or the connection. */
export type ImportProblem = FileProblem | AnkiRefusal | 'lost';

const EXPECTED_EVERY_MS = 3_000;

/** Brings the cards of another app: reads them here, sends them, and follows what the server makes of them. */
export function useStudyImport() {
  const account = userStore();
  const anki = ankiStore();
  const study = useStudy();
  const addon = useAnkiAddon();
  const files = useStudyFiles();

  /** The reader's last imports, newest first. */
  const recent = ref<StudyImport[]>([]);
  /** The one on the page, once the server has all its cards. */
  const current = ref<StudyImport | null>(null);
  const work = ref<ImportWork | null>(null);
  const problem = ref<ImportProblem | null>(null);
  /** How much of the work is done, 0 to 1, when that can be known. */
  const share = ref<number | null>(null);
  const source = ref<ImportSource | null>(null);
  /** What there is to choose from, in Anki. */
  const overview = shallowRef<AnkiOverview | null>(null);
  /** What stayed behind in the file, by import: only this tab knows. */
  const left = useState<Record<string, ReadSummary['left']>>('nd-study-import-left', () => ({}));
  /** Waiting for the server to take an order. */
  const ordering = ref(false);

  let app: OtherApp | null = null;
  /** The cards on their way. There is no `id` until the server knows of them. */
  let parcel: { start: ImportStart; left: ReadSummary['left']; id: string | null; sent: number } | null = null;
  let stop = new AbortController();

  /** Ends whatever was going on. What comes next watches the signal, to end the same way. */
  function begin(): AbortSignal {
    stop.abort();
    stop = new AbortController();
    problem.value = null;
    share.value = null;
    return stop.signal;
  }

  function close(): void {
    app?.close();
    app = null;
    parcel = null;
    source.value = null;
    overview.value = null;
    work.value = null;
  }

  const fail = (from: ImportSource | 'file', error: unknown) => {
    if (error instanceof UnusableFileError) problem.value = error.problem;
    else problem.value = error instanceof AnkiRefusedError ? error.refusal : 'connect_error';
    posthog.capture('study_import_unreadable', { from, problem: problem.value });
  };

  /** Opens the reader's cards. Those of an app where there is nothing to choose are sent right away. */
  async function open(from: 'file' | 'anki', openApp: () => Promise<OtherApp>, weights?: number[]): Promise<void> {
    const signal = begin();
    close();
    work.value = from;
    try {
      const opened = await openApp();
      if (signal.aborted) return opened.close();
      app = opened;
      source.value = opened.source;
      overview.value = opened.overview;
      work.value = 'choosing';
    } catch (error) {
      if (signal.aborted) return;
      work.value = null;
      return fail(from, error);
    }
    if (!overview.value) await bring(null, weights);
  }

  const timeZone = () => study.settings.value?.timeZone ?? deviceTimeZone();

  /** `weights` are the ones of Jiten, which its file does not have. */
  const readFile = (file: File, weights?: number[]) => open('file', () => openFile(file, timeZone()), weights);

  const askAnki: AskAnki = async (action, params) => {
    const answer = await anki.executeAction(action, params, { silent: true });
    if (answer && !answer.error) return answer.result;
    const refusal = anki.connectFailure ?? 'unreachable';
    throw new AnkiRefusedError(refusal === 'unreachable' && (await isBlockedByBrowser()) ? 'browser' : refusal);
  };

  /** The Anki open on this computer, once it lets us in. */
  async function openAnki(): Promise<AskAnki> {
    const allowed = await askAnki('requestPermission');
    if (!isRecord(allowed) || allowed.permission !== 'granted') throw new AnkiRefusedError('permission_denied');
    if (allowed.requireApikey) throw new AnkiRefusedError('key');
    return askAnki;
  }

  /** Reads the cards that are in it. */
  const readAnki = () => open('anki', async () => openLiveAnki(await openAnki(), timeZone()));

  /** Reads the cards the reader chose and sends them. */
  async function bring(choice: AnkiChoice | null, weights?: number[]): Promise<void> {
    if (!app) return;
    const { read, source: from, overview: choices } = app;
    const signal = begin();
    work.value = 'cards';
    try {
      const {
        cards,
        answers,
        settings,
        left: behind,
      } = await read(choice, (part) => {
        if (!signal.aborted) share.value = part;
      });
      if (signal.aborted) return;
      posthog.capture('study_import_read', { source: from, cards, answers });
      parcel = {
        start: {
          source: from,
          cards,
          settings: weights ? { ...settings, weights } : settings,
          timeZone: deviceTimeZone(),
        },
        left: behind,
        id: null,
        sent: 0,
      };
    } catch (error) {
      if (signal.aborted) return;
      // They can choose something else.
      work.value = choices ? 'choosing' : null;
      return fail(from, error);
    }
    await send();
  }

  /** Sends the cards, from where the connection left them. */
  async function send(): Promise<void> {
    if (!app || !parcel) return;
    const signal = begin();
    const { chunk } = app;
    const batch = parcel;
    const { start } = batch;
    work.value = 'sending';
    share.value = batch.sent / start.cards;
    try {
      batch.id ??= (await importApi.start(start, Number(account.userId))).import.id;
      while (batch.sent < start.cards) {
        signal.throwIfAborted();
        const { count, body } = await chunk(batch.sent);
        signal.throwIfAborted();
        await importApi.send(batch.id, body);
        batch.sent += count;
        share.value = batch.sent / start.cards;
      }
      signal.throwIfAborted();
      const { import: sent } = await importApi.check(batch.id);
      signal.throwIfAborted();
      left.value = { ...left.value, [sent.id]: batch.left };
      if (app.files) {
        files.hold(app.files(), sent.id);
        app = null;
      }
      close();
      void follow(sent);
    } catch (error) {
      if (signal.aborted) return;
      const status = apiErrorStatus(error);
      // Another one is bringing its cards in, from another tab or device: that is what there is to see.
      if (status === 409) {
        close();
        return load();
      }
      // Somebody else has signed in meanwhile, in another tab: the page changes to theirs, without these cards.
      if (status === 403) return void account.getBasicInfo();
      // The server gave this one up, so going on is starting again.
      if (status === 400 || status === 404) Object.assign(batch, { id: null, sent: 0 });
      handleApiError('study:import-send-failed', error, { toastKey: false });
      problem.value = 'lost';
    }
  }

  /** Shows an import, and asks how it goes until there is something for the reader to see or to decide. */
  async function follow(one: StudyImport): Promise<void> {
    const signal = begin();
    const wasWorking = isAtWork(one);
    current.value = one;
    if (wasWorking) {
      for await (const now of importSteps(one.id, signal)) current.value = now;
    }
    if (signal.aborted) return;
    if (current.value?.status === 'done') void files.load();
    if (!wasWorking || current.value?.status !== 'done') return;
    const { found } = current.value;
    posthog.capture('study_imported', {
      source: one.source,
      words: found?.words,
      merged: found?.merged,
      reviews: found?.reviews,
      vocabulary: found?.vocabulary,
      unknown: found?.unknown,
      ambiguous: found?.ambiguous,
      pictures: found?.pictures,
      sounds: found?.sounds,
    });
    await refresh();
  }

  async function order(give: (id: string) => Promise<{ import: StudyImport }>): Promise<void> {
    if (!current.value || ordering.value) return;
    ordering.value = true;
    try {
      void follow((await give(current.value.id)).import);
    } catch (error) {
      handleApiError('study:import-failed', error);
    } finally {
      ordering.value = false;
    }
  }

  /** Brings in what was found: the cards, and with them how the reader had it set up and their pictures and sounds. */
  const apply = (wanted: { settings: boolean; media: boolean }) =>
    order(async (id) => {
      const applying = await importApi.apply(id, wanted);
      if (wanted.media) files.bring(id);
      else files.drop();
      return applying;
    });
  /** Goes on with one that failed, where it was. What the reader wanted of it is known there. */
  const goOn = () =>
    order((id) =>
      current.value?.found ? importApi.apply(id, { settings: false, media: false }) : importApi.check(id),
    );

  /** Takes back the cards of an import, this one or an older one. */
  async function undo(one: StudyImport): Promise<void> {
    ordering.value = true;
    files.stop();
    const undone = await undoImport(one);
    if (undone) {
      if (current.value?.id === one.id) current.value = undone;
      void files.load();
      await refresh();
    }
    ordering.value = false;
  }

  /** Back to the beginning. What had not come in is forgotten. */
  async function leave(): Promise<void> {
    const pending =
      parcel?.id ?? (['checking', 'ready', 'failed'].includes(current.value?.status ?? '') && current.value?.id);
    begin();
    close();
    files.drop();
    current.value = null;
    try {
      if (pending) await importApi.cancel(pending);
    } catch (error) {
      handleApiError('study:import-cancel-failed', error, { toastKey: false });
    }
    await load();
  }

  /** The last imports. One that is waiting for something is shown again, wherever it was started. */
  async function load(): Promise<void> {
    const reader = account.userId;
    try {
      const { imports } = await importApi.list();
      if (account.userId !== reader) return;
      recent.value = imports;
      const last = imports[0];
      const waits = isAtWork(last ?? null) || last?.status === 'ready' || last?.status === 'failed';
      if (last && waits && !work.value && !current.value) void follow(last);
    } catch (error) {
      handleApiError('study:imports-failed', error, { toastKey: false });
    }
  }
  /** Their Anki was asked for its history, and has not sent all of it yet: how much of it is here. */
  const expected = computed(() => {
    if (!addon.history.value) return null;
    const { import: id } = addon.history.value;
    const arriving = recent.value.find((one) => one.id === id);
    return { id, share: arriving?.cards ? arriving.received / arriving.cards : null };
  });
  const { pause, resume } = useIntervalFn(
    async () => {
      if (document.visibilityState !== 'visible') return;
      const wasExpected = Boolean(expected.value);
      await addon.load();
      if (wasExpected) await load();
    },
    EXPECTED_EVERY_MS,
    { immediate: false },
  );
  watch(
    () => Boolean(expected.value),
    (waits) => (waits ? resume() : pause()),
    { immediate: import.meta.client },
  );
  /** They do not want it any more. What had arrived goes too. */
  async function forget(): Promise<void> {
    await addon.forgetHistory();
    await load();
  }

  /** The start page counts what came in or went away. */
  const refresh = () => Promise.all([load(), study.load()]);

  watch(
    () => account.userId,
    () => {
      begin();
      close();
      current.value = null;
      recent.value = [];
      left.value = {};
      if (account.isLoggedIn) void load();
    },
  );
  onScopeDispose(() => {
    stop.abort();
    close();
  });

  return {
    recent,
    current,
    work,
    problem,
    share,
    source,
    overview,
    left,
    ordering,
    expected,
    forget,
    readFile,
    readAnki,
    openAnki,
    bring,
    send,
    apply,
    goOn,
    undo,
    leave,
    load,
  };
}
