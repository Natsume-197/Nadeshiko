import { START_LEVELS, type StartLevel } from '@brigadasos/nadeshiko-shared/startLevels';
import type { Welcome, WelcomeKnown, WelcomeResult, WelcomeUndo } from '@brigadasos/nadeshiko-shared/welcomeApi';
import { keep, kept, nextQuestion, roughly, type Answer, type WordApp } from '~/utils/welcome';
import { authReturnToStorage, consumeAuthReturnTo } from '~/utils/authAnalytics';
import { handleApiError } from '~/utils/apiError';
import { sourceOfShow, studyApi } from '~/utils/study';
import { sendChange } from '~/utils/studyChanges';
import type { SourceName } from '@brigadasos/nadeshiko-shared/studyApi';
import { deckOrder, deckTitle, deckParts, type Goal, isGoal, partKey, sourceOf } from '~/utils/welcomeGoals';

const API = '/v1/user/welcome';
type Step = 'hello' | 'goal' | 'shows' | 'level' | 'import' | 'test' | 'result' | 'elsewhere' | 'deck' | 'features';

/** What the welcome has put in their deck, to change only that if they go back and answer something else. */
interface Given {
  name: string;
  parts: string[];
  order: ReturnType<typeof deckOrder>;
  words: number[];
}

/** Where they are, for a reload and for coming back from a card. */
interface Place {
  step: Step;
  level?: StartLevel;
  answers: Answer[];
  revealed: boolean;
  result?: WelcomeResult;
  undone?: WelcomeKnown;
  skipped: boolean;
  app?: WordApp;
  brought: boolean;
  learning?: number;
  goals?: Goal[];
  shows?: SourceName[];
  suggested?: SourceName;
  deck?: number | null;
  given?: Given;
  away?: 'anki' | null;
  from?: Step;
  tested?: Tested;
}
/** What the test said, for whoever goes to bring words from another app and comes back without them. */
interface Tested {
  result?: WelcomeResult;
  undone?: WelcomeKnown;
}
const inThisTab = () => sessionStorage;
const inThisBrowser = () => localStorage;

export function useWelcome() {
  const { locale, t } = useI18n();
  const router = useRouter();
  const localePath = useLocalePath();
  const account = userStore();
  const reader = Number(account.userId);
  const { overview, loadOverview, setComprehensionFilter, working } = useVocabulary();
  const { study } = useStudyWords();
  const analytics = usePostHog();
  const { play, stop, preload, playing, sounding, seconds } = useSceneAudio();
  const { ideas, load: loadShows } = useShowIdeas();
  const step = ref<Step>('hello');
  const level = ref<StartLevel>();
  const pool = shallowRef<Welcome>();
  const answers = ref<Answer[]>([]);
  const revealed = ref(false);
  const result = shallowRef<WelcomeResult>();
  /** What still counts after taking the test back. */
  const undone = shallowRef<WelcomeKnown>();
  const busy = ref(false);
  const failed = ref(false);
  const skipped = ref(false);
  /** Where they bring their words from. */
  const app = ref<WordApp>();
  const brought = ref(false);
  /** Of the words they brought, those they are still learning there. */
  const learning = ref(0);
  /** What the last test changed. A new one takes its place, even another day. */
  const changed = shallowRef<WelcomeUndo>();
  /** Why they learn, and what that puts in their first deck. */
  const goals = ref<Goal[]>([]);
  /** The shows they chose to learn from, if they learn for anime. */
  const shows = ref<SourceName[]>([]);
  /** The deck made for them, once it is. */
  const deck = ref<number | null>(null);
  const given = shallowRef<Given>();
  /** Where they left the questions from, to bring words or to skip them: the arrow back returns there. */
  const from = ref<Step>('level');
  const tested = shallowRef<Tested>();
  /** They said that they study with Anki. */
  const away = ref<'anki' | null>(null);
  /** They go on reviewing there: only what they know comes, and they are not offered a deck. */
  const inAnki = computed(() => away.value === 'anki' && app.value === 'anki');
  /** A deck is offered to whoever said why they learn, also with words from somewhere else. */
  const wantsDeck = computed(() => goals.value.length > 0 && !inAnki.value);
  /** Past N5 it is likely they study with something already, and they know what is asked: whether they do is asked
   * before their deck. Whoever begins is not asked, and finds the way out on the deck. */
  const asksElsewhere = computed(
    () => wantsDeck.value && !brought.value && !skipped.value && ['n4', 'n3', 'n2'].some((one) => one === level.value),
  );
  /** Without a show of their own, the easiest one for them. Once it is on their deck it stays, also after a reload. */
  const suggested = shallowRef<SourceName>();
  const deckShows = computed<SourceName[]>(() =>
    shows.value.length ? shows.value : suggested.value ? [suggested.value] : [],
  );
  let suggesting: Promise<void> | undefined;
  async function suggest() {
    if (!goals.value.includes('anime') || shows.value.length || suggested.value) return;
    await loadShows();
    const easiest = ideas.value.find(({ coverUrl }) => coverUrl) ?? ideas.value[0];
    suggested.value = easiest && sourceOfShow(easiest);
  }
  watch(step, (to) => {
    if (to === 'elsewhere' || to === 'deck') suggesting = suggest();
  });
  /** The level their deck is for: the one they said, or the one that the words they brought come to. */
  const deckLevel = computed(() => {
    if (!brought.value) return level.value;
    const known = result.value?.known ?? 0;
    const said = START_LEVELS.findIndex(({ id }) => id === level.value);
    return START_LEVELS.findLast(({ words }, i) => words <= known || i <= said)?.id;
  });
  const zero = computed(() => !level.value && !brought.value && !skipped.value);
  const parts = computed(() =>
    deckParts(
      goals.value,
      deckLevel.value,
      deckShows.value,
      zero.value ? { hiragana: t('study.kana.hiragana'), katakana: t('study.kana.katakana') } : undefined,
    ),
  );
  const name = computed(() => {
    const { key, name: filled } = deckTitle(goals.value, parts.value);
    return t(key, { name: filled ?? '' });
  });
  const last = computed(() => answers.value.at(-1));
  const question = computed(() => (revealed.value ? last.value : next()));
  const missed = computed(() =>
    answers.value
      .filter((a) => !a.known && !a.madeUp)
      .map((a) => a.item)
      .sort((a, b) => a.rank - b.rank),
  );
  /** The words that count, as they are told. */
  const total = computed(() => {
    if (undone.value) return undone.value.known;
    const known = result.value?.known ?? 0;
    return brought.value ? known : roughly(known);
  });

  function next(list = answers.value) {
    if (pool.value && level.value) return nextQuestion(pool.value.words, level.value, list);
  }

  watch([step, question], () => {
    const current = question.value;
    if (step.value !== 'test' || !current || !import.meta.client) return;
    const upcoming = revealed.value
      ? [next()]
      : [true, false].map((known) => next([...answers.value, { ...current, known }]));
    const scenes = [current, ...upcoming].flatMap((q) => q?.item.scene ?? []);
    for (const scene of scenes.slice(1)) new Image().src = scene.image;
    preload([], { pictures: false, words: false, others: scenes.map((s) => s.audio) });
  });

  function go(to: Step) {
    stop();
    step.value = to;
    window.scrollTo(0, 0);
    analytics?.capture('welcome_step', {
      step: to,
      level: brought.value || to === 'import' ? 'import' : (level.value ?? (skipped.value ? 'skipped' : 'zero')),
      answered: answers.value.length,
    });
  }

  async function load() {
    failed.value = false;
    try {
      const data = await $fetch<Welcome>(API, { query: { locale: locale.value }, timeout: 15000 });
      pool.value = data;
      failed.value = !data.words.length;
    } catch (error) {
      failed.value = true;
      handleApiError('welcome.load', error, { toastKey: false });
    }
  }

  const placeKey = `nd-welcome-place-${reader}`;
  const changedKey = `nd-welcome-changed-${reader}`;
  const place = (): Place => ({
    step: step.value,
    level: level.value,
    answers: answers.value,
    revealed: revealed.value,
    result: result.value,
    undone: undone.value,
    skipped: skipped.value,
    app: app.value,
    brought: brought.value,
    learning: learning.value,
    goals: goals.value,
    shows: shows.value,
    suggested: suggested.value,
    deck: deck.value,
    given: given.value,
    away: away.value,
    from: from.value,
    tested: tested.value,
  });
  let leaving = false;
  /** Where they were is only known in the browser. Until then no screen shows, or the greeting would flash first. */
  const ready = ref(false);
  /** Goes on where they were. */
  function resume() {
    const was = kept<Place>(inThisTab, placeKey);
    if (!was) {
      // They have just connected their Anki, and go on in the page that it opened.
      if (window.location.hash === '#anki') {
        begin('import');
        app.value = 'anki';
      }
      return;
    }
    step.value = was.step;
    level.value = was.level;
    answers.value = was.answers;
    revealed.value = was.revealed;
    result.value = was.result;
    undone.value = was.undone;
    skipped.value = was.skipped;
    app.value = was.app;
    brought.value = was.brought;
    learning.value = was.learning ?? 0;
    goals.value = (was.goals ?? []).filter(isGoal);
    shows.value = was.shows ?? [];
    suggested.value = was.suggested;
    deck.value = was.deck ?? null;
    given.value = was.given;
    away.value = was.away ?? null;
    from.value = was.from ?? 'level';
    tested.value = was.tested;
  }
  onMounted(() => {
    changed.value = kept<WelcomeUndo>(inThisBrowser, changedKey);
    void load();
    resume();
    ready.value = true;
    watch(
      () => JSON.stringify(place()),
      () => {
        if (!leaving) keep(inThisTab, placeKey, place());
      },
    );
    watch(changed, (undo) => keep(inThisBrowser, changedKey, undo));
  });

  function begin(to: Step, id?: StartLevel, skipping = false) {
    level.value = id;
    answers.value = [];
    revealed.value = false;
    skipped.value = skipping;
    app.value = undefined;
    brought.value = false;
    learning.value = 0;
    undone.value = undefined;
    result.value = undefined;
    suggested.value = undefined;
    away.value = null;
    from.value = 'level';
    tested.value = undefined;
    go(to);
  }
  function choose(id?: StartLevel) {
    begin(id ? 'test' : 'result', id);
    if (!id) void saveZero();
  }

  /** To bring words from another app. From their deck, or on the way to it, what they have answered stays. */
  function startImport() {
    const at = step.value;
    if (at === 'level') return begin('import');
    from.value = at;
    tested.value = { result: result.value, undone: undone.value };
    away.value = null;
    app.value = undefined;
    go('import');
  }
  /** Out of bringing words without them: as it was before. */
  function leaveImport() {
    brought.value = false;
    skipped.value = false;
    learning.value = 0;
    result.value = tested.value?.result;
    undone.value = tested.value?.undone;
  }

  /** Their words are in: what they know now. */
  function bring() {
    brought.value = true;
    skipped.value = false;
    suggested.value = undefined;
    learning.value = overview.value?.counts.learning ?? 0;
    return save();
  }

  function answer(known: boolean) {
    if (!question.value || busy.value || revealed.value) return;
    answers.value.push({ ...question.value, known });
    revealed.value = true;
    play(question.value.item.scene.audio);
  }
  function advance() {
    stop();
    if (!next()) return save();
    revealed.value = false;
  }

  async function save() {
    if (busy.value || (!level.value && !brought.value)) return;
    busy.value = true;
    stop();
    try {
      const query = { locale: locale.value };
      const told = brought.value
        ? await $fetch<WelcomeResult>(`${API}/brought`, { query })
        : await sendChange<WelcomeResult>(`${API}/test`, {
            method: 'POST',
            body: {
              ...query,
              reader,
              level: level.value,
              answers: answers.value.map(({ item, known, madeUp }) => ({ id: item.id, known, madeUp })),
              undo: changed.value,
            },
          });
      if (told.undo) changed.value = told.undo;
      result.value = told;
      undone.value = undefined;
      go('result');
      void loadOverview(true);
    } catch (error) {
      handleApiError('welcome.save', error);
    } finally {
      busy.value = false;
    }
  }
  /** They start from nothing: their vocabulary does not ask it again, and what an earlier test said does not stay. */
  async function saveZero() {
    if (busy.value) return;
    busy.value = true;
    try {
      await sendChange(`${API}/zero`, { method: 'POST', body: { reader, undo: changed.value } });
      if (changed.value) analytics?.capture('welcome_undone');
      changed.value = undefined;
      void loadOverview(true);
    } catch (error) {
      handleApiError('welcome.zero', error);
    } finally {
      busy.value = false;
    }
  }
  async function takeBack() {
    const undo = changed.value;
    if (!undo || busy.value) return;
    busy.value = true;
    try {
      const left = await sendChange<WelcomeKnown>(`${API}/undo`, { method: 'POST', body: { reader, undo } });
      changed.value = undefined;
      if (result.value) undone.value = left;
      void loadOverview(true);
      analytics?.capture('welcome_undone');
    } catch (error) {
      handleApiError('welcome.undo', error);
    } finally {
      busy.value = false;
    }
  }
  /** After what they know: the deck their answers make, if they said why they learn, and then the rest. */
  function afterResult() {
    if (!wantsDeck.value) return go('features');
    go(asksElsewhere.value ? 'elsewhere' : 'deck');
  }
  /** What they said they study with: here, Anki, or another app, whose words they then bring. */
  function studyWith(choice: 'here' | 'anki' | 'other') {
    analytics?.capture('welcome_elsewhere', { choice, level: level.value ?? 'zero', asked: asksElsewhere.value });
    away.value = null;
    if (choice === 'here') go('deck');
    else if (choice === 'other') startImport();
  }
  /** They review in Anki and stay there: what they know comes, if they want, so that Nadeshiko counts it. */
  function stayInAnki() {
    startImport();
    away.value = 'anki';
    app.value = 'anki';
  }
  /** The decks of their Anki that they review here too are on their way: they do not need another. */
  function withAnki() {
    skipped.value = false;
    away.value = 'anki';
    go('features');
  }
  function withoutDeck() {
    analytics?.capture('welcome_deck_without', { level: level.value ?? 'zero', goals: [...goals.value] });
    away.value = null;
    go('features');
  }
  /** From why they learn: what they watch, if it is anime, and then what they know. */
  function afterGoals() {
    go(goals.value.includes('anime') ? 'shows' : 'level');
  }
  function toggleShow(source: SourceName) {
    const at = shows.value.findIndex(({ media }) => media?.publicId === source.media?.publicId);
    if (at >= 0) shows.value.splice(at, 1);
    else shows.value.push(source);
  }
  function toggleGoal(goal: Goal) {
    const at = goals.value.indexOf(goal);
    if (at >= 0) goals.value.splice(at, 1);
    else goals.value.push(goal);
  }
  /** Puts their deck as it is on the screen: its sources, then the words they missed. The first time it is made. Coming
   * back to it changes only what they answered differently, and leaves what they have put in it themselves. */
  async function makeDeck() {
    if (busy.value || Number(account.userId) !== reader) return;
    busy.value = true;
    try {
      await suggesting;
      const wanted = { name: name.value, parts: parts.value.map(partKey), order: deckOrder(parts.value) };
      const isNew = !deck.value;
      if (
        JSON.stringify(wanted) !==
        JSON.stringify({ name: given.value?.name, parts: given.value?.parts, order: given.value?.order })
      ) {
        if (!deck.value || !(await changeDeck(deck.value, wanted))) {
          const { id } = await studyApi.createDeck(
            { name: name.value, sources: parts.value.map(sourceOf), settings: { newOrder: wanted.order } },
            reader,
          );
          deck.value = id;
          given.value = undefined;
        }
        given.value = { ...wanted, words: given.value?.words ?? [] };
      }
      const had = given.value?.words ?? [];
      const fromScenes = missed.value
        .filter(({ id }) => !had.includes(id))
        .map(({ id: wordId, reading, scene }) => ({ wordId, reading, segment: scene.id }));
      if (fromScenes.length && deck.value) {
        await studyApi.add(fromScenes, 'scene', reader, { deck: deck.value });
        given.value = { ...wanted, words: [...had, ...fromScenes.map(({ wordId }) => wordId)] };
      }
      if (isNew)
        analytics?.capture('welcome_deck', {
          level: deckLevel.value ?? 'zero',
          goals: goals.value,
          sources: parts.value.map(({ why }) => why),
          missed: fromScenes.length,
        });
      away.value = null;
      go('features');
    } catch (error) {
      handleApiError('welcome.deck', error);
    } finally {
      busy.value = false;
    }
  }
  /** False when that deck is not there any more. */
  async function changeDeck(id: number, wanted: Omit<Given, 'words'>): Promise<boolean> {
    const now = (await studyApi.overview()).summary.decks.find((one) => one.id === id);
    if (!now) return false;
    const has = new Map(now.sources.map((source) => [partKey({ source }), source.id]));
    const missing = parts.value.filter((part) => !has.has(partKey(part)));
    // The new ones go in first: if something fails halfway, the deck is never left empty.
    if (missing.length) {
      const { ids } = await studyApi.addSources(id, missing.map(sourceOf), reader);
      for (const [i, part] of missing.entries()) if (ids[i]) has.set(partKey(part), ids[i]);
    }
    for (const key of given.value?.parts ?? []) {
      const source = has.get(key);
      if (!source || wanted.parts.includes(key)) continue;
      await studyApi.removeSource(source);
      has.delete(key);
    }
    await studyApi.orderSources(
      id,
      wanted.parts.flatMap((key) => has.get(key) ?? []),
    );
    // A name of their own stays.
    const isRenamed = now.name === given.value?.name && now.name !== wanted.name;
    const isReordered = given.value?.order !== wanted.order;
    if (isRenamed || isReordered)
      await studyApi.updateDeck(id, {
        ...(isRenamed && { name: wanted.name }),
        ...(isReordered && { settings: { newOrder: wanted.order } }),
      });
    return true;
  }
  async function back() {
    if (busy.value || working.value) return;
    if (step.value === 'goal') go('hello');
    else if (step.value === 'shows') go('goal');
    else if (step.value === 'level') go(goals.value.includes('anime') ? 'shows' : 'goal');
    else if (step.value === 'deck') go(skipped.value ? 'import' : asksElsewhere.value ? 'elsewhere' : 'result');
    else if (step.value === 'elsewhere') {
      away.value = null;
      go(asksElsewhere.value ? 'result' : 'deck');
    }
    // From the decks of their Anki, without an app to bring words from.
    else if (step.value === 'features' && away.value && !app.value) go('elsewhere');
    // Without an app, they skipped the questions; with one, only the wait for its words.
    else if (step.value === 'features' && skipped.value && !app.value) go(from.value);
    else if (step.value === 'features') go(wantsDeck.value ? 'deck' : skipped.value ? 'import' : 'result');
    else if (step.value === 'import') {
      // From where they review, only Anki was asked for: back is that question, not the other apps.
      const isOut = !app.value || inAnki.value;
      leaveImport();
      app.value = undefined;
      if (isOut) go(from.value);
    } else if (step.value === 'result' && brought.value) {
      if (!inAnki.value) app.value = undefined;
      go('import');
    } else if (step.value === 'result') {
      // While they go over their answers, an estimate that they do not see does not stay. If it cannot be taken back now,
      // the next one takes its place.
      if (level.value) await takeBack();
      revealed.value = answers.value.length > 0;
      go(level.value ? 'test' : 'level');
    } else if (revealed.value) {
      stop();
      answers.value.pop();
      revealed.value = false;
    } else if (answers.value.length) revealed.value = true;
    else go('level');
  }
  function skip() {
    const at = step.value;
    if (at === 'test') return save();
    // They go on while their words come from their Anki: their deck does not have to wait for them either.
    if (at === 'import') {
      skipped.value = true;
      return go(wantsDeck.value ? 'deck' : 'features');
    }
    begin('features', undefined, true);
    from.value = at;
  }
  async function open(feature?: string, path?: string) {
    // A link that opens in another tab by itself.
    if (feature === 'fromDiscord') return analytics?.capture('discord_bot_install_clicked', { surface: 'welcome' });
    if (busy.value || Number(account.userId) !== reader) return;
    busy.value = true;
    try {
      // With a deck of their own, those words are in it already.
      if (feature === 'study' && missed.value.length && !deck.value) {
        const added = await study(
          missed.value.map(({ id, reading, word, scene }) => ({
            wordId: id,
            reading,
            headword: word,
            segment: scene.id,
          })),
          'scene',
        );
        if (!added) return;
      }
      analytics?.capture('welcome_finished', { feature: feature ?? 'done' });
      if (feature === 'atLevel' && total.value) setComprehensionFilter(1, 'exact');
      // Back from a card, the others are still here.
      if (path) await router.push(localePath(path));
      else {
        leaving = true;
        keep(inThisTab, placeKey, undefined);
        await router.replace(consumeAuthReturnTo(authReturnToStorage()) ?? localePath('/'));
      }
    } finally {
      busy.value = false;
    }
  }
  return {
    ready,
    step,
    level,
    pool,
    answers,
    question,
    last,
    missed,
    revealed,
    result,
    total,
    undone,
    busy,
    failed,
    zero,
    app,
    brought,
    learning,
    working,
    play,
    playing,
    sounding,
    seconds,
    load,
    go,
    choose,
    startImport,
    goals,
    shows,
    deck,
    parts,
    name,
    wantsDeck,
    toggleGoal,
    toggleShow,
    asksElsewhere,
    skipped,
    from,
    away,
    studyWith,
    stayInAnki,
    withAnki,
    inAnki,
    withoutDeck,
    afterGoals,
    afterResult,
    makeDeck,
    bring,
    answer,
    advance,
    back,
    skip,
    save,
    undo: takeBack,
    open,
  };
}
