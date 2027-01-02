import {
  type DeckSettings,
  type DeckSettingsPatch,
  type NewSource,
  type SourceOptions,
  studyApi,
  type StudyDeck,
  type StudySettings,
  type StudySettingsPatch,
  type StudySource,
  type StudySummary,
} from '~/utils/study';
import { apiErrorStatus, handleApiError } from '~/utils/apiError';
import { posthog } from '~/utils/posthogClient';
import { hasChangedSince, readingsOfPage } from '~/utils/studyChanges';
import { episodeAt } from '~/utils/studyDecks';
import { sendWhatWaits } from '~/utils/studyQueue';
import type { StudyCalendar } from '~/utils/studyStats';

/** What the reader studies and how: the state behind the start page and its settings. */
export function useStudy() {
  const account = userStore();
  const settings = useState<StudySettings | null>('nd-study-settings', () => null);
  const summary = useState<StudySummary | null>('nd-study-summary', () => null);
  /** When the server said it. */
  const readAt = useState<number>('nd-study-read-at', () => 0);
  /** Nothing was changed here since then. */
  const isCurrent = () => !hasChangedSince(readAt.value);
  /** The days that went by and the ones to come, which the start page asks for when it shows them. */
  const calendar = useState<StudyCalendar | null>('nd-study-calendar', () => null);
  /** Whose they are: they do not outlive a sign-out, so the next account never sees them. */
  const owner = useState<string | null>('nd-study-owner', () => account.userId);
  const loading = ref(false);
  const failed = ref(false);
  /** Answers of theirs that this device could not send yet, so the numbers do not have them. */
  const unsent = ref(0);

  watch(
    () => account.userId,
    (reader) => {
      if (owner.value === reader) return;
      owner.value = reader;
      settings.value = null;
      summary.value = null;
      calendar.value = null;
      unsent.value = 0;
    },
    { immediate: true },
  );

  /** How many changes have begun, and how many are not over yet. */
  let changes = 0;
  const pending = ref(0);
  /** The same of the settings. They go one after another: each has the list of profiles as the one before left it. */
  let saves = 0;
  const saving = ref(0);
  let lastSave: Promise<unknown> = Promise.resolve();
  const reading = readingsOfPage();
  async function load(): Promise<void> {
    const reader = account.userId;
    const at = changes;
    loading.value = true;
    failed.value = false;
    try {
      const outbox = await sendWhatWaits(Number(reader));
      if (account.userId === reader) unsent.value = outbox.size;
      // It may not know of a setting that is on its way there, nor of one that changes meanwhile.
      const turn = saving.value > 0 ? null : saves;
      const asked = Date.now();
      const isLate = reading();
      const overview = await studyApi.overview();
      // One that came after this was asked reads it all again when it is over.
      if (account.userId !== reader || at !== changes || isLate()) return;
      if (turn === saves) settings.value = overview.settings;
      summary.value = overview.summary;
      readAt.value = asked;
    } catch (error) {
      failed.value = account.userId === reader;
      handleApiError('study:overview-failed', error, { toastKey: false });
    } finally {
      loading.value = pending.value > 0;
    }
  }

  /** Shows the change at once; one that could not be saved goes back to what the server has. */
  async function saveSettings(patch: StudySettingsPatch): Promise<boolean> {
    const turn = ++saves;
    const reader = account.userId;
    const before = settings.value;
    if (before) {
      settings.value = { ...before, ...patch, options: { ...before.options, ...patch.options } } as StudySettings;
    }
    const send = () => studyApi.settings(patch, Number(reader));
    const sent = saving.value > 0 ? lastSave.then(send) : send();
    lastSave = sent.catch(() => {});
    saving.value += 1;
    try {
      const saved = (
        await sent.finally(() => {
          saving.value -= 1;
        })
      ).settings;
      const template = patch.options?.template;
      if (template) posthog.capture('study_template_chosen', { template });
      // The answer to an older change does not know about the newer one.
      if (turn === saves && account.userId === reader) settings.value = saved;
      return true;
    } catch (error) {
      handleApiError('study:settings-failed', error);
      await load();
      return false;
    }
  }

  /** More new words, today only: of one deck, or of the first ones that have them. */
  async function askForMore(count: number, deck?: number): Promise<boolean> {
    const reader = account.userId;
    try {
      const saved = (await studyApi.moreWords(count, Number(reader), deck)).settings;
      if (account.userId === reader) settings.value = saved;
      return true;
    } catch (error) {
      handleApiError('study:more-words-failed', error);
      await load();
      return false;
    }
  }

  let queue: Promise<unknown> = Promise.resolve();
  /** Any change to the decks moves today's counts too, so all of it is read again. They go one after another, in the order
   * they were made. */
  async function change(source: string, action: () => Promise<unknown>): Promise<boolean> {
    changes++;
    pending.value++;
    const done = queue.then(action);
    queue = done.catch(() => {});
    try {
      await done;
    } catch (error) {
      handleApiError(source, error);
      return false;
    } finally {
      pending.value--;
      if (pending.value === 0) await load();
    }
    return true;
  }
  /** Shows a change in a deck at once. */
  function show(id: number, changed: (deck: StudyDeck) => StudyDeck): void {
    if (!summary.value) return;
    const decks = summary.value.decks.map((deck) => (deck.id === id ? changed(deck) : deck));
    summary.value = { ...summary.value, decks };
  }

  function sourcesAdded(sources: readonly NewSource[]): void {
    for (const source of sources) {
      const list = source.kind === 'word_set' ? source.list : null;
      posthog.capture('study_source_added', { kind: source.kind, list, ...source.options });
    }
  }
  const reader = () => Number(account.userId);

  /** The number of the deck that it is now. Null when it could not be made. */
  async function createDeck(deck: {
    name: string;
    sources?: NewSource[];
    settings?: DeckSettings;
  }): Promise<number | null> {
    let id: number | null = null;
    await change('study:deck-create-failed', async () => {
      ({ id } = await studyApi.createDeck(deck, reader()));
      posthog.capture('study_deck_created', { sources: deck.sources?.length ?? 0 });
      sourcesAdded(deck.sources ?? []);
    });
    return id;
  }
  const addSources = (deck: number, sources: NewSource[]) =>
    change('study:source-add-failed', async () => {
      await studyApi.addSources(deck, sources, reader());
      sourcesAdded(sources);
    });
  const renameDeck = (id: number, name: string) =>
    change('study:deck-update-failed', () => studyApi.updateDeck(id, { name }));
  /** A setting without a value goes back to the one of the reader. */
  const setDeckSettings = (id: number, settings: DeckSettingsPatch) => {
    posthog.capture('study_deck_settings_set', { ...settings });
    show(id, (deck) => {
      const all = Object.entries({ ...deck.settings, ...settings }).filter(([, value]) => value !== null);
      return { ...deck, settings: Object.fromEntries(all) };
    });
    return change('study:deck-update-failed', () => studyApi.updateDeck(id, { settings }));
  };
  /** Answers with its deck of their Anki, if it had one, for it to be brought back; with `waiting` when answers that are
   * not in Anki yet would be lost and `lose` does not accept it; and with null when it could not be deleted. */
  async function deleteDeck(
    id: number,
    how: { moveTo?: number; lose?: boolean; forget?: boolean; forgetKnown?: boolean },
  ): Promise<{ anki: string | null } | 'waiting' | null> {
    let gone: { anki: string | null } | 'waiting' | null = null;
    await change('study:deck-delete-failed', async () => {
      try {
        gone = await studyApi.deleteDeck(id, how);
        posthog.capture('study_deck_deleted', {
          moved: how.moveTo !== undefined,
          forgotten: how.forget === true,
          forgotKnown: how.forgetKnown === true,
        });
      } catch (error) {
        if (apiErrorStatus(error) !== 409) throw error;
        gone = 'waiting';
      }
    });
    return gone;
  }
  const restoreDeck = (id: number, anki: string | null) =>
    change('study:deck-restore-failed', () => studyApi.restoreDeck(id, anki));
  /** Answers with what brings it back, or null when it could not be done. */
  async function forgetHistory(): Promise<number | null> {
    let at: number | null = null;
    await change('study:history-forget-failed', async () => {
      ({ at } = await studyApi.forgetHistory(reader()));
      posthog.capture('study_history_forgotten');
    });
    return at;
  }
  const restoreHistory = (at: number) =>
    change('study:history-restore-failed', () => studyApi.restoreHistory(at, reader()));
  const removeSource = (id: number) => change('study:source-remove-failed', () => studyApi.removeSource(id));
  const restoreSource = (id: number) => change('study:source-restore-failed', () => studyApi.restoreSource(id));
  const setSourceActive = (id: number, active: boolean) =>
    change('study:source-update-failed', () => studyApi.updateSource(id, { active }));
  const setSourceOptions = (id: number, options: SourceOptions) => {
    posthog.capture('study_source_options_set', { ...options });
    return change('study:source-update-failed', () => studyApi.updateSource(id, { options }));
  };

  /** Each press of its buttons shows at once, and only the last one of those that wait is sent. */
  const episodes = new Map<number, SourceOptions>();
  function setSourceEpisode(
    deck: number,
    { id, options }: Pick<StudySource, 'id' | 'options'>,
    chosen: Partial<SourceOptions>,
  ): Promise<boolean> {
    const wanted = { ...options, ...chosen };
    episodes.set(id, wanted);
    show(deck, (one) => ({
      ...one,
      sources: one.sources.map((source) =>
        source.id === id && source.episodes
          ? {
              ...source,
              options: wanted,
              episodes: { ...source.episodes, now: episodeAt(source.episodes, wanted) },
            }
          : source,
      ),
    }));
    return change('study:source-update-failed', async () => {
      if (episodes.get(id) !== wanted) return;
      posthog.capture('study_source_options_set', { ...wanted });
      await studyApi.updateSource(id, { options: wanted });
    });
  }

  /** A course of kana is always read. Writing it by hand is more to do, for who wants it. */
  function setKanaWriting(deck: number, id: number, isOn: boolean): Promise<boolean> {
    const skill = isOn ? 'both' : 'recognition';
    show(deck, (one) => ({
      ...one,
      sources: one.sources.map((source) =>
        source.id === id && source.kanji ? { ...source, kanji: { ...source.kanji, skill } } : source,
      ),
    }));
    return change('study:source-update-failed', () => studyApi.updateSource(id, { skill }));
  }

  function orderDecks(ids: number[]): Promise<boolean> {
    // They stay where the reader has let go of them.
    if (summary.value) {
      const { decks } = summary.value;
      summary.value = { ...summary.value, decks: ids.flatMap((id) => decks.find((deck) => deck.id === id) ?? []) };
    }
    return change('study:deck-order-failed', () => studyApi.orderDecks(ids));
  }
  function orderSources(deck: number, ids: number[]): Promise<boolean> {
    show(deck, (one) => ({
      ...one,
      sources: ids.flatMap((id) => one.sources.find((source) => source.id === id) ?? []),
    }));
    return change('study:source-order-failed', () => studyApi.orderSources(deck, ids));
  }

  return {
    settings,
    summary,
    readAt,
    isCurrent,
    calendar,
    loading,
    failed,
    unsent,
    /** Something that the reader changed is on its way to the server. */
    isChanging: computed(() => pending.value + saving.value > 0),
    load,
    saveSettings,
    askForMore,
    createDeck,
    renameDeck,
    setDeckSettings,
    deleteDeck,
    restoreDeck,
    orderDecks,
    forgetHistory,
    restoreHistory,
    addSources,
    removeSource,
    restoreSource,
    setSourceActive,
    setSourceOptions,
    setSourceEpisode,
    setKanaWriting,
    orderSources,
  };
}
