import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { useVocabulary } from '~/composables/useVocabulary';

/**
 * Opens one episode of the title page with the i+1 filter on (task 67), or the Smart Search paywall once the free
 * searches are used up. `peek` lets the spoiler guard through that episode for this page view: only the reader's
 * next episode asks for it. `path` is for callers outside the title page (/media/<slug>/episodes): the episode is
 * opened there instead of in the current URL.
 */
export function useEpisodePractice() {
  const { setQuery } = useQuerySync();
  const { setNextEpisodePeek } = useTrackerSync();
  const { overview, paywallPrompt, setComprehensionFilter } = useVocabulary();

  function openEpisodeI1(
    mediaPublicId: string,
    episode: number,
    options: { source: string; peek?: boolean; path?: string },
  ): boolean {
    usePostHog()?.capture('episode_practice_clicked', {
      media_public_id: mediaPublicId,
      episode,
      source: options.source,
    });
    if (!isSmartSearchFilterAllowed(overview.value?.access, 1) && overview.value?.quota?.remaining === 0) {
      usePostHog()?.capture('smart_search_upgrade_clicked', { level: 1, source: options.source });
      paywallPrompt.value = { reason: 'upgrade', level: 1 };
      if (options.path) void navigateTo(options.path);
      return false;
    }
    paywallPrompt.value = null;
    if (options.peek) setNextEpisodePeek(mediaPublicId, true);
    setComprehensionFilter(1, 'exact');
    if (options.path) void navigateTo(options.path);
    else setQuery({ episode: String(episode) }, { scroll: true });
    return true;
  }

  return { openEpisodeI1 };
}
