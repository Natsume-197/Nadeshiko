import type { Category, MediaSummary } from '@brigadasos/nadeshiko-sdk';
import type { TitleCoverage } from '~/composables/useVocabulary';
import { handleApiError } from '~/utils/apiError';
import { SHOW_CATEGORIES } from '~/utils/categories';

/** Titles looked at: the easiest of the catalog, as many as one request can bring. */
const LOOKED_AT = 40;

/** The titles of these kinds to begin with: the ones whose words the reader knows best, without those they have watched.
 * For who knows nothing yet, the easiest. */
export function useShowIdeas(kinds: readonly Category[] = SHOW_CATEGORIES) {
  const { loadOverview, keepMediaCoverage, mediaCoverage } = useVocabulary();
  const { titleStatus, load: loadTracker } = useTrackerSync();
  /** The ones of each kind that was asked for, and of all of them under null. */
  const found = shallowRef<ReadonlyMap<Category | null, MediaSummary[]>>(new Map());
  const kind = ref<Category | null>(null);
  const failed = ref(false);

  /** How much of the words of a show they know, in the hundred. Null while it is not known. */
  const percentOf = ({ publicId }: Pick<MediaSummary, 'publicId'>): number | null =>
    mediaCoverage.value[publicId]?.knownWordPct ?? null;
  const ideas = computed(() =>
    (found.value.get(kind.value) ?? [])
      .filter(({ publicId }) => titleStatus(publicId)?.status !== 'COMPLETED')
      // The ones that are as easy stay as they came.
      .sort((a, b) => (percentOf(b) ?? 0) - (percentOf(a) ?? 0)),
  );

  const loaded = computed(() => found.value.has(kind.value));

  /** One kind has its own easiest ones: few of them are among the easiest of all. */
  async function load(wanted: Category | null = null): Promise<void> {
    kind.value = wanted;
    failed.value = false;
    if (loaded.value) return;
    try {
      // Each title comes with how much of it they know, so they are in their order from the start.
      const [{ media, coverage }] = await Promise.all([
        $fetch<{ media: MediaSummary[]; coverage: Record<string, TitleCoverage> }>(
          '/v1/search/comprehension/media/catalog',
          { method: 'POST', body: { sort: 'EASIEST', take: LOOKED_AT, ...(wanted && { category: wanted }) } },
        ),
        loadOverview(),
        loadTracker(),
      ]);
      const some = media.filter(({ category }) => kinds.includes(category));
      keepMediaCoverage(
        some.map(({ publicId }) => publicId),
        coverage,
      );
      found.value = new Map(found.value).set(wanted, some);
    } catch (error) {
      if (kind.value === wanted) failed.value = true;
      handleApiError('study:show-ideas-failed', error, { toastKey: false });
    }
  }

  return { ideas, percentOf, loaded, failed, load };
}
