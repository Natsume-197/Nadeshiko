import type { MediaSummary } from '@brigadasos/nadeshiko-sdk';
import type { MediaEpisodeRow } from '~~/server/api/media/episodes/[publicId].get';

/** The numbers of the episodes of a show, to pick one. */
export function useEpisodeNumbers() {
  const numbers = ref<number[]>([]);
  let asked: MediaSummary | null = null;

  async function load(media: MediaSummary): Promise<void> {
    asked = media;
    numbers.value = Array.from({ length: media.episodeCount ?? 0 }, (_, i) => i + 1);
    // Some shows begin at 0 or leave a number out.
    const rows = await $fetch<MediaEpisodeRow[]>(`/api/media/episodes/${media.publicId}`).catch(() => null);
    if (rows && asked === media) numbers.value = rows.map(({ episodeNumber }) => episodeNumber);
  }

  return { numbers, load };
}
