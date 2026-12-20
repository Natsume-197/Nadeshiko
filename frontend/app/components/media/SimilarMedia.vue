<script setup lang="ts">
import type { Category } from '@brigadasos/nadeshiko-sdk';
import { buildMediaPath } from '~/utils/routes';

interface SimilarMediaItem {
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

const props = defineProps<{ publicId: string }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
const { mediaName } = useMediaName();

// Loaded during SSR so the links between titles are in the HTML crawlers read. A slow or failed lookup is cut short
// and leaves the section out of the HTML; the browser then asks once more after mount.
const { data, refresh } = useAsyncData<SimilarMediaItem[] | null>(
  () => `media-similar-${props.publicId}`,
  async () => {
    if (!props.publicId) return [];
    try {
      const res = await $fetch<{ items: SimilarMediaItem[] }>(
        `/api/media/similar/${encodeURIComponent(props.publicId)}`,
        { timeout: 3000 },
      );
      return res?.items ?? [];
    } catch {
      return null;
    }
  },
  { default: () => [] },
);
const items = computed(() => data.value ?? []);
onMounted(() => {
  if (data.value === null) void refresh();
});
</script>

<template>
  <section v-if="items.length" data-testid="media-similar" class="mt-7">
    <h2 class="mb-3 text-sm font-semibold tracking-tight text-ink sm:text-[0.9375rem]">{{ t('mediaSimilar.title') }}</h2>
    <ul class="grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-5 md:grid-cols-7 lg:grid-cols-8">
      <li v-for="item in items" :key="item.publicId" data-testid="media-similar-card" class="w-full min-w-0">
        <NuxtLink :to="localePath(buildMediaPath(item.slug))" class="group relative block w-full">
          <div
            class="nd-cover-frame relative block aspect-[2/3] w-full overflow-hidden rounded-lg border-none bg-[rgb(var(--c-white)_/_0.06)]"
          >
            <MediaCover
              :media="item"
              :alt="mediaName(item) || item.nameEn || item.nameRomaji || item.nameJa || 'Media cover image'"
            />
          </div>

          <div class="mt-1.5 flex flex-col items-center justify-center text-center">
            <h3 lang="ja" class="line-clamp-2 text-center text-xs font-semibold group-hover:underline">
              {{ mediaName(item) }}
            </h3>
          </div>
          <div class="mt-0.5 flex flex-col items-center justify-center text-center text-ink-muted">
            <p class="text-center text-[11px] font-medium tabular-nums">
              {{ formatNumber(item.segmentCount) }} {{ $t('animeList.sentenceCount') }}
            </p>
            <p class="text-center text-[11px] font-medium tabular-nums">
              <MediaCountLabel :media="item" />
            </p>
          </div>
        </NuxtLink>
      </li>
    </ul>
  </section>
</template>
