import type { StartLevel } from '@brigadasos/nadeshiko-shared/startLevels';
import type { Welcome, WelcomeKnown, WelcomeResult, WelcomeUndo } from '@brigadasos/nadeshiko-shared/welcomeApi';
import { keep, kept, nextQuestion, roughly, type Answer, type WordApp } from '~/utils/welcome';
import { authReturnToStorage, consumeAuthReturnTo } from '~/utils/authAnalytics';
import { handleApiError } from '~/utils/apiError';

const API = '/v1/user/welcome';
type Step = 'level' | 'import' | 'test' | 'result' | 'features';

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
}
const inThisTab = () => sessionStorage;
const inThisBrowser = () => localStorage;

export function useWelcome() {
  const { locale } = useI18n();
  const router = useRouter();
  const localePath = useLocalePath();
  const account = userStore();
  const reader = Number(account.userId);
  const { overview, loadOverview, setComprehensionFilter, working } = useVocabulary();
  const { study } = useStudyWords();
  const analytics = usePostHog();
  const { play, stop, preload, playing, sounding, seconds } = useSceneAudio();
  const step = ref<Step>('level');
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
  const zero = computed(() => !level.value && !brought.value && !skipped.value);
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
      level: level.value ?? (brought.value || to === 'import' ? 'import' : skipped.value ? 'skipped' : 'zero'),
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
  });
  let leaving = false;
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
  }
  onMounted(() => {
    changed.value = kept<WelcomeUndo>(inThisBrowser, changedKey);
    void load();
    resume();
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
    go(to);
  }
  function choose(id?: StartLevel) {
    begin(id ? 'test' : 'result', id);
    // Somebody who starts from nothing does not keep what an earlier test said.
    if (!id) void takeBack();
  }

  /** Their words are in: what they know now. */
  function bring() {
    brought.value = true;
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
        : await $fetch<WelcomeResult>(`${API}/test`, {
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
  async function takeBack() {
    const undo = changed.value;
    if (!undo || busy.value) return;
    busy.value = true;
    try {
      const left = await $fetch<WelcomeKnown>(`${API}/undo`, { method: 'POST', body: { reader, undo } });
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
  async function back() {
    if (busy.value || working.value) return;
    if (step.value === 'features') go(skipped.value ? 'level' : 'result');
    else if (step.value === 'import' && app.value) app.value = undefined;
    else if (step.value === 'result' && brought.value) begin('import');
    else if (step.value === 'result') {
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
    if (step.value === 'test') return save();
    begin('features', undefined, true);
  }
  async function open(feature?: string, path?: string) {
    // A link that opens in another tab by itself.
    if (feature === 'fromDiscord') return analytics?.capture('discord_bot_install_clicked', { surface: 'welcome' });
    if (busy.value || Number(account.userId) !== reader) return;
    busy.value = true;
    try {
      if (feature === 'study' && missed.value.length) {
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
    startImport: () => begin('import'),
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
