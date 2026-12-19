import { mdiBookCheckOutline, mdiHeartPulse } from '@mdi/js';
import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { authIntentStorage } from '~/utils/authAnalytics';
import { isMobileBrowser } from '~/utils/ankiAddress';
import {
  CARD_HEALTH_NUDGE_KEY,
  CARD_HEALTH_NUDGE_MIN_EXPORTS,
  canShowFeatureNudge,
  NUDGE_AFTER_SUCCESS_MS,
  SMART_SEARCH_NUDGE_KEY,
  hasVisitedCardHealth,
  incrementExportCount,
  markCardHealthVisited,
  markSmartSearchUsed,
  readExportCount,
  readFeatureNudge,
  recordFeatureNudgeShown,
  shouldOfferCardHealthNudge,
  shouldOfferSmartSearchNudge,
  smartSearchAlreadyUsed,
  smartSearchDailyLimit,
  stopFeatureNudge,
} from '~/utils/featureNudges';
import { canRaiseNudge, recordGlobalNudge, sessionIntentStorage } from '~/utils/nudgeBudget';
import { openNudgePanels, raiseNudgePanel } from './useNudgePanel';

/**
 * One contextual suggestion after a successful Anki export, or Smart Search after a manual import.
 * Both wait out the success toast, then ask only when their own caps and the shared budget agree.
 */

let cardHealthTimer: ReturnType<typeof setTimeout> | undefined;
let smartSearchTimer: ReturnType<typeof setTimeout> | undefined;

function guarded(step: () => void) {
  if (!import.meta.client) return;
  try {
    step();
  } catch {
    // Discovery is optional. It must not turn a successful export or import into a failure.
  }
}

export function useFeatureNudges() {
  function budgetOpen(now: number): boolean {
    return canRaiseNudge({
      now,
      loggedIn: Boolean(userStore().isLoggedIn),
      openPanels: openNudgePanels.value,
      storage: authIntentStorage(),
      session: sessionIntentStorage(),
    });
  }

  function suggestAfterExport() {
    const storage = authIntentStorage();
    const now = Date.now();
    const exportCount = readExportCount(storage);
    if (
      exportCount < CARD_HEALTH_NUDGE_MIN_EXPORTS ||
      !budgetOpen(now) ||
      !userStore().isLoggedIn ||
      isMobileBrowser(navigator.userAgent)
    )
      return;
    const overview = useVocabulary().overview.value;
    if (!overview) return;
    if (!overview.enabled || smartSearchAlreadyUsed(storage, overview.quota)) return showCardHealth();
    // Mining itself adds unreviewed words. Those alone cannot personalize an i+1 search.
    const { known, learning, activeWordSets } = overview.counts;
    if (known || learning || activeWordSets || overview.frequencyBootstrapRank !== null || overview.ankiConfig) {
      if (isSmartSearchFilterAllowed(overview.access)) return showCardHealth();
      return showSmartSearch(known + learning + activeWordSets + (overview.frequencyBootstrapRank ?? 0));
    }

    const key = 'nd-anki-vocab-nudge';
    if (!canShowFeatureNudge(readFeatureNudge(storage, key), now)) return;
    const ask = recordFeatureNudgeShown(storage, key, now);
    recordGlobalNudge(storage, sessionIntentStorage(), now);
    const { $i18n } = useNuxtApp();
    const localePath = useLocalePath();
    const track = (action: 'shown' | 'clicked' | 'dismissed') =>
      usePostHog()?.capture(`anki_vocabulary_nudge_${action}`, { export_count: exportCount, ask_number: ask });
    track('shown');
    raiseNudgePanel({
      iconPath: mdiBookCheckOutline,
      title: $i18n.t('featureNudge.importAnki.title'),
      message: $i18n.t('featureNudge.importAnki.message'),
      actionLabel: $i18n.t('featureNudge.importAnki.action'),
      dismissLabel: $i18n.t('featureNudge.dismiss'),
      onAction: () =>
        guarded(() => {
          stopFeatureNudge(storage, key, Date.now());
          track('clicked');
          useState('anki-import-requested', () => false).value = true;
          void navigateTo({
            path: localePath('/tools/vocabulary'),
            query: { tab: 'sources', from: 'anki_export_nudge' },
          });
        }),
      onDismiss: () =>
        guarded(() => {
          stopFeatureNudge(storage, key, Date.now());
          track('dismissed');
        }),
    });
  }

  function showCardHealth() {
    const storage = authIntentStorage();
    const now = Date.now();
    const exportCount = readExportCount(storage);
    if (
      !shouldOfferCardHealthNudge({
        loggedIn: Boolean(userStore().isLoggedIn),
        mobile: isMobileBrowser(navigator.userAgent),
        exportCount,
        visited: hasVisitedCardHealth(storage),
        record: readFeatureNudge(storage, CARD_HEALTH_NUDGE_KEY),
        now,
        budgetOpen: budgetOpen(now),
      })
    ) {
      return;
    }

    const askNumber = recordFeatureNudgeShown(storage, CARD_HEALTH_NUDGE_KEY, now);
    recordGlobalNudge(storage, sessionIntentStorage(), now);
    usePostHog()?.capture('card_health_nudge_shown', { export_count: exportCount, ask_number: askNumber });

    const { $i18n } = useNuxtApp();
    const localePath = useLocalePath();
    raiseNudgePanel({
      iconPath: mdiHeartPulse,
      title: $i18n.t('featureNudge.cardHealth.title'),
      message: $i18n.t('featureNudge.cardHealth.message'),
      actionLabel: $i18n.t('featureNudge.cardHealth.action'),
      dismissLabel: $i18n.t('featureNudge.dismiss'),
      onAction: () => {
        guarded(() => {
          stopFeatureNudge(storage, CARD_HEALTH_NUDGE_KEY, Date.now());
          markCardHealthVisited(storage);
          usePostHog()?.capture('card_health_nudge_clicked', { export_count: exportCount, ask_number: askNumber });
          void navigateTo({ path: localePath('/tools/card-health'), query: { from: 'anki_export_nudge' } });
        });
      },
      onDismiss: () => {
        guarded(() => {
          stopFeatureNudge(storage, CARD_HEALTH_NUDGE_KEY, Date.now());
          usePostHog()?.capture('card_health_nudge_dismissed', {
            export_count: exportCount,
            ask_number: askNumber,
          });
        });
      },
    });
  }

  function showSmartSearch(matched: number) {
    const storage = authIntentStorage();
    const now = Date.now();
    const overview = useVocabulary().overview.value;
    if (
      !shouldOfferSmartSearchNudge({
        loggedIn: Boolean(userStore().isLoggedIn),
        matched,
        alreadyUsed: smartSearchAlreadyUsed(storage, overview?.quota),
        noDailyCap: isSmartSearchFilterAllowed(overview?.access),
        record: readFeatureNudge(storage, SMART_SEARCH_NUDGE_KEY),
        now,
        budgetOpen: budgetOpen(now),
      })
    ) {
      return;
    }

    const askNumber = recordFeatureNudgeShown(storage, SMART_SEARCH_NUDGE_KEY, now);
    recordGlobalNudge(storage, sessionIntentStorage(), now);
    const count = smartSearchDailyLimit(overview?.quota);
    usePostHog()?.capture('smart_search_nudge_shown', { ask_number: askNumber });

    const { $i18n } = useNuxtApp();
    const localePath = useLocalePath();
    raiseNudgePanel({
      iconPath: mdiBookCheckOutline,
      title: $i18n.t('featureNudge.smartSearch.title'),
      message: $i18n.t('featureNudge.smartSearch.message', { count }),
      actionLabel: $i18n.t('featureNudge.smartSearch.action'),
      dismissLabel: $i18n.t('featureNudge.dismiss'),
      onAction: () => {
        guarded(() => {
          stopFeatureNudge(storage, SMART_SEARCH_NUDGE_KEY, Date.now());
          markSmartSearchUsed(storage);
          usePostHog()?.capture('smart_search_nudge_clicked', { ask_number: askNumber });
          // i+1 is the sentence with one new word, which is what the copy just promised.
          useVocabulary().setComprehensionFilter(1, 'exact');
          void navigateTo(localePath('/search'));
        });
      },
      onDismiss: () => {
        guarded(() => {
          stopFeatureNudge(storage, SMART_SEARCH_NUDGE_KEY, Date.now());
          usePostHog()?.capture('smart_search_nudge_dismissed', { ask_number: askNumber });
        });
      },
    });
  }

  return {
    /** Call after the success toast. The panel itself waits so the toast is read first. */
    afterAnkiExport() {
      guarded(() => {
        if (!userStore().isLoggedIn) return;
        const storage = authIntentStorage();
        if (!storage) return;
        incrementExportCount(storage);
        if (cardHealthTimer) clearTimeout(cardHealthTimer);
        const nuxtApp = useNuxtApp();
        cardHealthTimer = setTimeout(() => {
          cardHealthTimer = undefined;
          nuxtApp.runWithContext(() => guarded(suggestAfterExport));
        }, NUDGE_AFTER_SUCCESS_MS);
      });
    },

    /**
     * Call after a user-started Anki vocabulary import that matched at least one word.
     * Silent background refreshes are not an import the reader just finished.
     */
    afterVocabImport(matched: number) {
      guarded(() => {
        if (!userStore().isLoggedIn || matched <= 0) return;
        if (!authIntentStorage()) return;
        if (smartSearchTimer) clearTimeout(smartSearchTimer);
        const nuxtApp = useNuxtApp();
        smartSearchTimer = setTimeout(() => {
          smartSearchTimer = undefined;
          nuxtApp.runWithContext(() => guarded(() => showSmartSearch(matched)));
        }, NUDGE_AFTER_SUCCESS_MS);
      });
    },
  };
}
