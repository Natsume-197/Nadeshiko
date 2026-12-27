import { gapAfter, type Practice } from '~/stores/player';
import type { SearchResult, StudiedWord } from '~/types/search';
import { deviceTimeZone, sceneResult, STUDY_API, type StudyScene } from '~/utils/study';
import { type ListenWords, MOST_WORDS } from '@brigadasos/nadeshiko-shared/studyApi';

export { LISTEN_WORDS, MOST_WORDS, type ListenWords } from '@brigadasos/nadeshiko-shared/studyApi';

/** Words to listen to away from the screen (`/v1/user/study/listen`): their shape, their call and how long they take. */

/** How many scenes of each word to hear. */
export const SCENES_PER_WORD = [1, 2, 3] as const;
export type ScenesPerWord = (typeof SCENES_PER_WORD)[number];

export interface ListenList {
  /** The first ones to hear, up to `MOST_WORDS`, each with up to three scenes, best first. */
  words: Array<StudiedWord & { scenes: StudyScene[] }>;
  /** Every word there is, with the ones past the limit and the ones that no scene says. */
  total: number;
  /** False when they have not studied today: `today` brings the words of the last day they did. */
  isToday: boolean;
}

export const fetchListenList = (words: ListenWords, locale: 'en' | 'es', signal: AbortSignal) =>
  $fetch<ListenList>(`${STUDY_API}/listen`, { query: { words, locale, timeZone: deviceTimeZone() }, signal });

/** The scenes of a word go together, so that the ear can find what they have in common. */
export const listenPlaylist = ({ words }: ListenList, perWord: ScenesPerWord): SearchResult[] =>
  words.flatMap(({ scenes, ...studiedWord }) =>
    scenes.slice(0, perWord).map((scene) => ({ ...sceneResult(scene), studiedWord })),
  );

const scenesOf = (playlist: readonly SearchResult[]) => playlist.map(({ segment }) => segment.publicId).join();
/** Whether two lists play the same, one after leaving the page and coming back, for example. */
export const isSamePlaylist = (one: readonly SearchResult[], other: readonly SearchResult[]): boolean =>
  scenesOf(one) === scenesOf(other);

/** Minutes that clips of these lengths, in ms, take with their pauses. */
export function listenMinutes(clips: readonly number[], { gap, times }: Practice, playbackRate: number): number {
  const ms = clips.reduce((sum, clip) => sum + times * (clip / playbackRate + gapAfter(clip, gap, playbackRate)), 0);
  return Math.max(1, Math.round(ms / 60_000));
}

export const clipLengths = (playlist: readonly SearchResult[]): number[] =>
  playlist.map(({ segment }) => segment.endTimeMs - segment.startTimeMs);

/** What a clip of these lists usually lasts, to say how long some words take before asking for them. */
const USUAL_CLIP_MS = 2_800;
export const usualLengths = (words: number, perWord: ScenesPerWord): number[] =>
  Array(Math.min(words, MOST_WORDS) * perWord).fill(USUAL_CLIP_MS);
