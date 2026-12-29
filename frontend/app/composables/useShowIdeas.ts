import type { MediaSummary } from '@brigadasos/nadeshiko-sdk';
import { handleApiError } from '~/utils/apiError';

/** Shows looked at: the easiest of the catalog, as many as one request can bring. */
const LOOKED_AT = 40;

/** The shows to begin with: the ones whose words the reader knows best, without those they have watched. For who knows
 * nothing yet, the easiest. */
export function useShowIdeas() {
  const sdk = useNadeshikoSdk();
  const { loadOverview, loadMediaComprehension, mediaComprehension } = useVocabulary();
  const { titleStatus, load: loadTracker } = useTrackerSync();
  const shows = shallowRef<MediaSummary[]>([]);
  const failed = ref(false);

  /** How much of the words of a show they know, in the hundred. Null while it is not known. */
  const percentOf = ({ publicId }: Pick<MediaSummary, 'publicId'>): number | null =>
    mediaComprehension.value[publicId]?.knownWordPct ?? null;
  const ideas = computed(() =>
    shows.value
      .filter(({ publicId }) => titleStatus(publicId)?.status !== 'COMPLETED')
      // The ones that are as easy stay as they came.
      .sort((a, b) => (percentOf(b) ?? 0) - (percentOf(a) ?? 0)),
  );

  async function load(): Promise<void> {
    failed.value = false;
    try {
      const [{ media }] = await Promise.all([
        sdk.listMedia({ sort: 'EASIEST', take: LOOKED_AT }),
        loadOverview(),
        loadTracker(),
      ]);
      // Nothing from YouTube is studied.
      const some = media.filter(({ category }) => category !== 'YOUTUBE');
      await loadMediaComprehension(some.map(({ publicId }) => publicId));
      shows.value = some;
    } catch (error) {
      failed.value = true;
      handleApiError('study:show-ideas-failed', error, { toastKey: false });
    }
  }

  return { ideas, percentOf, failed, load };
}
