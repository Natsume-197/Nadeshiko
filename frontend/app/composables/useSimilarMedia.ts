import { serverTimed } from '~/utils/serverTimed';
import type { Category } from '@brigadasos/nadeshiko-sdk';

export interface SimilarMediaItem {
  publicId: string;
  slug: string;
  nameJa: string;
  nameRomaji: string;
  nameEn: string;
  category: Category;
  airingFormat: string;
  seasonYear: number | null;
  segmentCount: number;
  episodeCount: number;
  studio: string | null;
  genres: string[];
  coverUrl: string;
  score: number;
  reason: string;
}

/**
 * The titles shown under "similar" on a title's overview. The overview starts this alongside its other lookups and
 * the section component reads the same key, so the server render does not wait for the parent before asking. A slow
 * or failed lookup is cut short and returns null; the section then asks once more after mount.
 */
export function useSimilarMedia(publicId: () => string) {
  return useAsyncData<SimilarMediaItem[] | null>(
    () => `media-similar-${publicId()}`,
    (nuxtApp) =>
      serverTimed(nuxtApp, 'similar', async () => {
        const id = publicId();
        if (!id) return [];
        try {
          const res = await $fetch<{ items: SimilarMediaItem[] }>(`/api/media/similar/${encodeURIComponent(id)}`, {
            timeout: 3000,
          });
          return res?.items ?? [];
        } catch {
          return null;
        }
      }),
    { default: () => [] },
  );
}
