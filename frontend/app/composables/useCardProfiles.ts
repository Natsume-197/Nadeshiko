import { CARD_SETTINGS, type CardProfile, PROFILE_LIMITS, profileOf } from '@brigadasos/nadeshiko-shared/studyApi';
import type { StudyDeck, StudyOptions, StudySettings, StudySettingsPatch } from '~/utils/study';
import { posthog } from '~/utils/posthogClient';
import { isAsInAnki, isOnlyAnki } from '~/utils/studyDecks';
import { USUAL_PROFILE } from '~/utils/studyOption';

/** What a change of a profile needs of whoever holds the settings. */
export interface ProfilesPlace {
  settings: () => StudySettings;
  /** Null while they are on their way. */
  decks: () => readonly StudyDeck[] | null;
  /** The deck whose cards are being changed, with its profile: to choose another one is to give it to the deck. Undefined
   * where they are only looked at, and null for the cards of no deck, which go as usual. */
  deck: () => { id: number; profile: number | undefined } | null | undefined;
  /** Shows it at once. False when it could not be saved. */
  save: (patch: StudySettingsPatch) => Promise<boolean>;
  assign: (deck: number, profile: number | null) => unknown;
}

/** The one that is looked at in the settings, where there is no deck to say it. */
export const useLookedProfile = () => useState('nd-study-profile', () => USUAL_PROFILE);

const isOfCard = (key: string) => (CARD_SETTINGS as readonly string[]).includes(key);
const lookIn = (options: StudyOptions): CardProfile['look'] =>
  Object.fromEntries(CARD_SETTINGS.map((key) => [key, options[key]]));

/** The ways that the cards can be, each with its name, and the one that is being changed. */
export function useCardProfiles({ settings, decks, deck, save, assign }: ProfilesPlace) {
  const { t } = useI18n();
  const offer = useActionToast();

  const made = computed((): CardProfile[] => settings().options.profiles ?? []);
  const all = computed(() => [
    { value: USUAL_PROFILE, label: t('study.card.usual') },
    ...made.value.map(({ id, name }) => ({ value: id, label: name })),
  ]);
  const idOf = (profile: number | undefined) => profileOf(settings().options, profile)?.id ?? USUAL_PROFILE;
  /** The deck of these cards, once its name is here. */
  const theirs = computed(() => decks()?.find(({ id }) => id === deck()?.id) ?? null);

  const looked = useLookedProfile();
  const chosen = computed({
    get: () => idOf(deck() === undefined ? looked.value : deck()?.profile),
    set: (id: number) => {
      const of = deck();
      if (of === undefined) looked.value = id;
      else if (of !== null) assign(of.id, id === USUAL_PROFILE ? null : id);
    },
  });
  const profile = computed(() => profileOf(settings().options, chosen.value));
  const name = computed(() => profile.value?.name ?? t('study.card.usual'));
  /** The decks that go by it. Those of their Anki, and the ones that came from it, look as they do there. */
  const users = computed(
    () =>
      decks()?.filter((one) => !isOnlyAnki(one) && !isAsInAnki(one) && idOf(one.settings.profile) === chosen.value) ??
      null,
  );
  /** The settings with what this profile says of the cards. */
  const now = computed((): StudySettings => {
    const all = settings();
    return { ...all, options: { ...all.options, ...profile.value?.look } };
  });

  const store = (profiles: CardProfile[]) => save({ options: { profiles } });
  /** What says how the cards are stays in the profile. The rest is of all of them. */
  function change({ options = {}, ...rest }: StudySettingsPatch) {
    const { template } = options;
    if (template && profile.value) posthog.capture('study_template_chosen', { template });
    if (!profile.value) return save({ ...rest, options });
    const { id } = profile.value;
    const entries = Object.entries(options);
    const look = Object.fromEntries(entries.filter(([key]) => isOfCard(key)));
    return save({
      ...rest,
      options: {
        ...Object.fromEntries(entries.filter(([key]) => !isOfCard(key))),
        profiles: made.value.map((one) => (one.id === id ? { ...one, look: { ...one.look, ...look } } : one)),
      },
    });
  }

  const canAdd = computed(() => made.value.length < PROFILE_LIMITS.count);
  const cut = (text: string) => [...text.trim()].slice(0, PROFILE_LIMITS.name).join('').trim();
  /** Begins as the one there is now, and is the one of the deck from then on. */
  async function add(called: string) {
    const label = cut(called);
    if (!label || !canAdd.value) return;
    const id = Math.max(Date.now(), ...made.value.map((one) => one.id + 1));
    const before = chosen.value;
    const saved = store([...made.value, { id, name: label, look: lookIn(now.value.options) }]);
    chosen.value = id;
    if (await saved) posthog.capture('study_card_profile_made', { profiles: made.value.length });
    else chosen.value = before;
  }
  const duplicate = () => add(t('study.card.copyName', { name: name.value }));
  function rename(called: string) {
    const label = cut(called);
    const id = profile.value?.id;
    if (label) store(made.value.map((one) => (one.id === id ? { ...one, name: label } : one)));
  }
  /** Its decks go as usual, and by it again if it comes back: they still say its name. */
  function remove() {
    const gone = profile.value;
    if (!gone) return;
    const at = made.value.indexOf(gone);
    store(made.value.filter((one) => one !== gone));
    offer(t('study.card.removed', { name: gone.name }), t('study.review.undo'), () => {
      const back = made.value.filter(({ id }) => id !== gone.id);
      store([...back.slice(0, at), gone, ...back.slice(at)]);
      if (deck() === undefined) looked.value = gone.id;
    });
  }

  return { all, chosen, profile, name, users, theirs, now, change, canAdd, add, duplicate, rename, remove };
}
export type CardProfiles = ReturnType<typeof useCardProfiles>;
