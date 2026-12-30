import type { SourceOptions } from '@brigadasos/nadeshiko-shared/studyApi';
import type { Db } from './db';
import type { SourceRef, WantedSource } from './sources';

/** A show that is studied episode by episode: which one its reader is at. */

/** The episodes of a show, and the one that follows what the reader's AniList or MyAnimeList says they have watched. */
export interface ShowEpisodes {
  numbers: readonly number[];
  list: number | null;
}

/** What says in a list that they have watched all of it. */
const ALL = 32_767;

/** The last one that is not after this: a list can be ahead of what we have, and a show can begin at 0. */
const upTo = (numbers: readonly number[], number: number): number =>
  numbers.findLast((one) => one <= number) ?? numbers[0] ?? 0;

/** The shows among these with their episodes. The numbers are the ones that the list counts by, as for its spoilers. */
export async function withEpisodes<S extends SourceRef>(
  db: Db,
  userId: number,
  sources: readonly S[],
): Promise<Array<S & { episodes?: ShowEpisodes }>> {
  const shows = sources.flatMap(({ kind, media_id }) => (kind === 'media' && media_id !== null ? media_id : []));
  if (shows.length === 0) return [...sources];
  const rows: Array<{ media: number; numbers: number[]; list: number | null }> = await db.query(
    `SELECT e.media_id AS media, array_agg(e.episode_number::int ORDER BY e.episode_number) AS numbers,
            (SELECT max(CASE WHEN p.status = 'COMPLETED' THEN ${ALL} ELSE p.progress + 1 END)
               FROM "UserMediaProgress" p WHERE p.user_id = $1 AND p.media_id = e.media_id) AS list
       FROM "Episode" e WHERE e.media_id = ANY($2::int[]) AND e.num_segments > 0 GROUP BY e.media_id`,
    [userId, shows],
  );
  const found = new Map(
    rows
      .filter(({ numbers }) => numbers.length > 1)
      .map(({ media, numbers, list }) => [media, { numbers, list: list === null ? null : upTo(numbers, list) }]),
  );
  return sources.map((source) => {
    const episodes = source.kind === 'media' ? found.get(source.media_id ?? 0) : undefined;
    return episodes ? { ...source, episodes } : source;
  });
}

/** The episode the reader is at. The one they chose holds until their list says another: the last thing done wins. */
export function episodeNow({ numbers, list }: ShowEpisodes, { episode, listAt }: SourceOptions): number {
  const isChosen = episode !== null && (list === null || list === listAt);
  return upTo(numbers, isChosen ? episode : (list ?? numbers[0] ?? 0));
}

/** The same source with the words of one episode only. */
const within = <S extends WantedSource>(source: S, episode: number): S => ({ ...source, kind: 'episode', episode });

/** The episode that the reader is at and the ones after it, each as a source. Null for what is studied whole. */
export function episodesAhead<S extends WantedSource>(source: S): S[] | null {
  const { episodes, options } = source;
  if (!episodes || !options.byEpisode) return null;
  const now = episodeNow(episodes, options);
  return episodes.numbers.filter((number) => number >= now).map((number) => within(source, number));
}

/** What the reader is studying of a source: the episode they are at, or all of it. */
export const studiedNow = <S extends WantedSource>(source: S): S => episodesAhead(source)?.[0] ?? source;

/** What the page needs to show the episode and to change it. */
export function viewOfEpisodes({ episodes, options }: WantedSource) {
  if (!episodes) return {};
  const { numbers, list } = episodes;
  const [first, last] = [numbers[0] ?? 0, numbers.at(-1) ?? 0];
  return { episodes: { now: episodeNow(episodes, options), first, last, list } };
}
