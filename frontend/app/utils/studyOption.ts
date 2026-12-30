import { computed, type WritableComputedRef } from 'vue';
import type { DeckSettings, StudyOptions, StudySettings, StudySettingsPatch } from '~/utils/study';

/** The options of the study area as a control has them: what is saved, and a change that is saved at once. */
export const optionsOf =
  (props: { settings: StudySettings }, emit: (event: 'save', patch: StudySettingsPatch) => void) =>
  <K extends keyof StudyOptions>(key: K): WritableComputedRef<StudyOptions[K]> =>
    computed({
      get: () => props.settings.options[key],
      set: (value: StudyOptions[K]) => emit('save', { options: { [key]: value } }),
    });

/** The usual profile, which is what the settings of all the decks say. The others have the id they were made with. */
export const USUAL_PROFILE = 0;
/** In the place of a profile, for a deck that came in a file from Anki: its cards as they looked there. */
export const AS_IN_ANKI = -1;

export type DeckSettingValue<K extends keyof DeckSettings> = NonNullable<DeckSettings[K]>;
type UsualSettings = { [K in keyof DeckSettings]-?: DeckSettingValue<K> };

/** What a deck does while it has nothing its own way: what the settings of all of them say. */
export const usualOf = ({ newPerDay, retention, options }: StudySettings): UsualSettings => ({
  newPerDay,
  retention,
  profile: USUAL_PROFILE,
  asInAnki: true,
  ...options,
});
export const isSameSetting = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** Whether a deck has something its own way. */
export const isOwnWay = (own: DeckSettings, usual: UsualSettings, key: keyof DeckSettings): boolean =>
  own[key] !== undefined && !isSameSetting(own[key], usual[key]);
