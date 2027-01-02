import { mediaGrammar } from '@app/controllers/mediaGrammarController';
import { mediaSimilar } from '@app/controllers/mediaSimilarityController';
import { referenceInsights, personalInsights } from '@app/controllers/titleInsightsController';
import { kanjiPageSentences } from '@app/controllers/kanjiSentencesController';
import express, {
  type Application,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import { toNodeHandler } from 'better-auth/node';
import { getRPCMetadata, RPCType } from '@opentelemetry/core';
import { context as otelContext } from '@opentelemetry/api';
import { auth } from '@config/auth';
import { AppDataSource } from '@config/database';
import { client as elasticsearchClient } from '@config/elasticsearch';
import { routeAuth } from 'generated/routeAuth';
import { invalidateAuthCachesAfterMutation } from '@app/middleware/authCacheInvalidation';
import {
  ankiCodeRateLimit,
  ankiFilesRateLimit,
  ownFilesRateLimit,
  ankiLinkRateLimit,
  authRateLimit,
  feedbackRateLimit,
  signInAddressRateLimit,
  signInGlobalRateLimit,
  unsubscribeRateLimit,
  sentenceWordsRateLimit,
} from '@app/middleware/rateLimit';
import { requireAnkiAddon } from '@app/middleware/ankiAddonAuth';
import { createInFlightLimit } from '@app/middleware/inFlightLimit';
import { addToStudyText, getStudyText, startStudyText } from '@app/controllers/studyTextsController';
import { deleteStudyFiles, getOwnFiles, listMissingFiles, saveStudyFiles } from '@app/controllers/studyFilesController';
import { loginCodeBinding } from '@app/middleware/loginCodeBinding';
import { attachAdminTierPreviewContext } from '@app/services/admin/tierPreview';
import { APP_ENVIRONMENT, getAppEnvironment } from '@config/environment';
import { config } from '@config/config';
import { search, getSearchStats, searchWords } from '@app/controllers/searchController';
import {
  getDictionaryKanji,
  getDictionaryKanjiCustom,
  getDictionaryKanjiIndex,
  getDictionaryVocabulary,
  identifyDictionaryWord,
  reverseDictionaryLookup,
  parseDictionarySentence,
} from '@app/controllers/dictionaryController';
import { getGrammarIndex, getGrammarLesson, getGrammarSearchable } from '@app/controllers/grammarController';
import { getEpisodeStats, getEpisodeWords } from '@app/controllers/episodePrepController';
import { getAdminAnki, setAdminAnki } from '@app/controllers/adminAnkiController';
import { getAdminOverview } from '@app/controllers/adminDashboardController';
import { getAdminTierPreview, setAdminTierPreview } from '@app/controllers/adminTierPreviewController';
import { listAdminFeedback, updateAdminFeedback } from '@app/controllers/adminFeedbackController';
import { getAdminApiUsage, getAdminDictionaries, listAdminAuditLog } from '@app/controllers/adminInsightsController';
import {
  deleteAdminUser,
  getAdminUser,
  getAdminUsersWithProviders,
  revokeAdminUserSessions,
  updateAdminUserRole,
} from '@app/controllers/adminUsersController';
import {
  getAdminPatreonOverview,
  refreshAdminPatreonConnection,
  refreshAllAdminPatreonConnections,
  unlinkAdminPatreonConnection,
} from '@app/controllers/adminPatreonController';
import {
  getAdminEmail,
  liftAdminEmailSuppression,
  listAdminEmailSuppressions,
  listAdminEmails,
  resendAdminEmail,
} from '@app/controllers/adminEmailController';
import {
  cancelAdminEmailBroadcast,
  createAdminEmailBroadcast,
  deleteAdminEmailBroadcast,
  estimateAdminEmailBroadcast,
  listAdminEmailBroadcasts,
  listAdminNotificationBroadcasts,
  listAdminNotificationSettings,
  previewAdminEmailTemplate,
  sendAdminEmailBroadcast,
  sendAdminNotificationBroadcast,
  serveEmailAsset,
  testAdminEmailBroadcast,
  updateAdminEmailBroadcast,
  updateAdminNotificationSetting,
  uploadAdminEmailAsset,
} from '@app/controllers/adminNotificationController';
import { handlePatreonWebhook, WEBHOOK_PATREON_PATH } from '@app/controllers/webhooks/patreonController';
import { handleSesWebhook, WEBHOOK_SES_PATH } from '@app/controllers/webhooks/sesController';
import { listTiers, getAdminUserQuota, updateAdminUserQuota } from '@app/controllers/adminQuotaController';
import { getAnnouncement, updateAnnouncement } from '@app/controllers/announcementController';
import {
  listMedia,
  getMediaCoverage,
  listMediaForReader,
  createMedia,
  getMedia,
  updateMedia,
  deleteMedia,
  searchMedia,
} from '@app/controllers/mediaController';
import {
  listCollections,
  getCollection,
  createCollection,
  updateCollection,
  deleteCollection,
  addSegmentToCollection,
  updateCollectionSegment,
  removeSegmentFromCollection,
  searchCollectionSegments,
  getCollectionStats,
} from '@app/controllers/collectionController';
import {
  listEpisodes,
  createEpisode,
  getEpisode,
  updateEpisode,
  deleteEpisode,
} from '@app/controllers/episodeController';
import {
  listSegments,
  createSegment,
  createSegmentsBatch,
  getSegment,
  getSegmentContext,
  updateSegment,
  listSegmentRevisions,
  restoreSegmentRevision,
  moderateEpisodeSegments,
} from '@app/controllers/segmentController';
import {
  createUserReport,
  listAdminReports,
  updateAdminReport,
  deleteAdminReport,
  batchUpdateAdminReports,
  bulkUpdateAdminReports,
  bulkDeleteAdminReports,
} from '@app/controllers/reportController';
import { createFeedback, getFeedbackFormToken } from '@app/controllers/feedbackController';
import {
  getEmailPreferencesByToken,
  handleEmailLinkClick,
  unsubscribeFromEmail,
  updateEmailPreferencesByToken,
} from '@app/controllers/emailController';
import { EMAIL_LINK_PATH } from '@app/services/email/returnLink';
import { getUserPreferences, updateUserPreferences } from '@app/controllers/preferencesController';
import {
  listUserActivity,
  getUserActivityHeatmap,
  getUserActivityStats,
  deleteUserActivity,
  trackUserActivity,
  deleteUserActivityByDate,
  deleteUserActivityById,
} from '@app/controllers/activityController';
import {
  getMe,
  getGrammarUsage,
  listExcludedMedia,
  addExcludedMedia,
  removeExcludedMedia,
  listFavoriteMedia,
  addFavoriteMedia,
  removeFavoriteMedia,
} from '@app/controllers/userController';
import { createUserApiKey } from '@app/controllers/apiKeyController';
import { listFamiliarMedia, clearFamiliarMedia, forgetFamiliarMedia } from '@app/controllers/familiarMediaController';
import { exportUserData } from '@app/controllers/userExportController';
import {
  completePatreonLink,
  getPatreonConnection,
  startPatreonLink,
  unlinkPatreon,
} from '@app/controllers/patreonConnectionController';
import {
  completeTrackerLink,
  getTrackerConnection,
  listTrackerMedia,
  startTrackerLink,
  syncTrackerConnection,
  unlinkTracker,
  updateTrackerSettings,
} from '@app/controllers/trackerConnectionController';
import {
  completeUserDictionaryUpload,
  deleteUserDictionary,
  listUserDictionaries,
  reserveUserDictionaryUpload,
  updateUserDictionaries,
  uploadUserDictionary,
  USER_DICTIONARY_UPLOAD_PATH,
} from '@app/controllers/userDictionaryController';
import {
  bulkUpsertManualMarks,
  deleteVocabularySource,
  dismissNonWordUnmatched,
  exportUserVocabulary,
  forgetDeletedDeck,
  getVocabularyOverview,
  getVocabularyWordStates,
  lookupVocabularyWordStates,
  getWordSetWords,
  importAnkiChunk,
  getAnkiImport,
  importJitenVocabulary,
  importJpdbVocabulary,
  importTextVocabulary,
  importWaniKaniVocabulary,
  listUnmatchedItems,
  listUserVocabularyWords,
  listWordSets,
  resetUserVocabulary,
  searchUserVocabulary,
  updateFrequencyBootstrap,
  updateStartLevel,
  updateDerivationGroups,
  updateWordSetSubscription,
  upsertManualMark,
  upsertVocabularyAlias,
  findSentenceWords,
} from '@app/controllers/vocabularyController';
import {
  checkCardExamples,
  handleCardHealthVocabulary,
  handleCardRescueQuota,
} from '@app/controllers/cardHealthController';
import { kanjiGrid, saveKanjiStudy } from '@app/controllers/kanjiGridController';
import { syncCardHealth } from '@app/controllers/cardHealthSyncController';
import { getLeechClips, listLeechRescue } from '@app/controllers/leechRescueController';
import {
  actOnStudyCards,
  askForMoreStudyWords,
  changeStudyDeck,
  addStudyCards,
  editStudyCard,
  exportStudy,
  finishStudySession,
  getStudy,
  getStudySample,
  getStudyWaiting,
  getStudyScenes,
  getStudySentence,
  patchStudySettings,
  saveStudyReviews,
  startStudySession,
  undoStudyReview,
} from '@app/controllers/studyController';
import {
  createStudyDeck,
  deleteStudyDeck,
  orderStudyDecks,
  restoreStudyDeck,
  updateStudyDeck,
} from '@app/controllers/studyDecksController';
import {
  addStudySources,
  countStudySources,
  orderStudySources,
  removeStudySource,
  restoreStudySource,
  updateStudySource,
} from '@app/controllers/studySourcesController';
import { listStudyCards, listStudyCardKeys, getStudyCard } from '@app/controllers/studyCardsController';
import {
  startStudyImport,
  listStudyImports,
  getStudyImport,
  getStudyNoteType,
  addStudyImportCards,
  checkStudyImport,
  applyStudyImport,
  undoStudyImport,
  cancelStudyImport,
} from '@app/controllers/studyImportController';
import {
  forgetStudyHistory,
  getCardStats,
  getStudyCalendar,
  getStudyHistory,
  getStudyStats,
  getStudyWordsKnown,
  listStudyAnswers,
  restoreStudyHistory,
} from '@app/controllers/studyStatsController';
import {
  getStudyCatchUp,
  previewStudyDates,
  moveStudyDates,
  undoStudyDates,
} from '@app/controllers/studyWorkloadController';
import {
  getModelProgress,
  getModelTitles,
  getSaidWords,
  runModel,
  setSaidWord,
  stopModel,
} from '@app/controllers/adminSaidWordsController';
import { getStudyAhead } from '@app/controllers/studyOfflineController';
import {
  getWelcome,
  getWordsBrought,
  saveWelcomeTest,
  saveWelcomeZero,
  undoWelcomeTest,
} from '@app/controllers/welcomeController';
import { getStudyListen } from '@app/controllers/studyListenController';
import { fitStudyMemory, getStudyMemory } from '@app/controllers/studyMemoryController';
import { getStudyReminder, patchStudyReminder } from '@app/controllers/studyReminderController';
import {
  endStudyRounds,
  extendStudyRounds,
  getStudyRounds,
  startStudyRounds,
} from '@app/controllers/studyRoundsController';
import {
  addAnkiHistoryCards,
  claimAnkiLink,
  claimAnkiNotes,
  countAnkiSwap,
  endAnkiHistory,
  endAnkiLink,
  finishAnkiNotes,
  getAddonState,
  getAnkiScenes,
  importAnkiWords,
  saveAnkiCollection,
  saveAnkiReviews,
  startAnkiHistory,
  startAnkiLink,
} from '@app/controllers/addonController';
import {
  claimDeckAnswers,
  finishDeckAnswers,
  planAddonDeck,
  planDeckLog,
  saveDeck,
  saveDeckCards,
  saveDeckFiles,
  saveDeckListing,
  saveDeckLog,
} from '@app/controllers/addonDeckController';
import { endKeptNotes, getKept, saveKeptFiles, saveKeptNotes } from '@app/controllers/addonKeptController';
import {
  chooseAnkiDeck,
  endAnkiDeckSession,
  getAnkiDeck,
  getAnkiDeckFile,
  keepAnkiDeck,
  leaveKeptScenes,
  resumeAnkiDeck,
  saveAnkiDeckReviews,
  startAnkiDeckSession,
  undoAnkiDeckReview,
} from '@app/controllers/ankiDeckController';
import {
  claimOwnCards,
  finishOwnCards,
  getOwnDeck,
  listCardsLackingNote,
  saveOwnDeck,
  saveOwnDeckNotes,
} from '@app/controllers/ankiOwnController';
import {
  answerAnkiCode,
  askAnkiHistory,
  deleteAnkiLink,
  deleteAnkiNote,
  forgetAnkiHistory,
  getAnkiCode,
  getAnkiLinks,
  saveAnkiWords,
  sendAnkiNote,
} from '@app/controllers/ankiLinkController';
import {
  getComprehensionCounts,
  getMediaComprehension,
  getMediaEpisodeComprehension,
  getMediaEpisodeImpact,
  searchWithComprehension,
} from '@app/controllers/smartSearchController';
import { requireSessionAuth } from '@app/middleware/authentication';
import { enforceSessionAdmin } from '@app/middleware/routePolicies';
import {
  boostContentRequest,
  createContentRequest,
  getContentRequestAllowance,
  listAdminContentRequests,
  listContentRequests,
  listMyContentRequests,
  mergeAdminContentRequest,
  previewContentRequest,
  unvoteContentRequest,
  updateAdminContentRequest,
  voteContentRequest,
  withdrawContentRequest,
} from '@app/controllers/contentRequestController';
import {
  createAdminPoll,
  deleteAdminPoll,
  listAdminPolls,
  listPolls,
  updateAdminPoll,
  votePoll,
} from '@app/controllers/pollController';
import {
  getStatsOverview,
  getCoveredWords,
  triggerCoveredWordsUpdate,
  startCoveredWordsUpdate,
  getCoveredWordsUpdateStatus,
} from '@app/controllers/statsController';
import { createRouter as createSearchRouter } from 'generated/routes/search';
import { createRouter as createMediaRouter } from 'generated/routes/media';
import { createRouter as createCollectionsRouter } from 'generated/routes/collections';
import { createRouter as createAdminRouter } from 'generated/routes/admin';
import { createRouter as createActivityRouter } from 'generated/routes/activity';
import { createRouter as createUserRouter } from 'generated/routes/user';
import { createRouter as createFeedbackRouter } from 'generated/routes/feedback';
import { createRouter as createEmailRouter } from 'generated/routes/email';
import { createRouter as createStatsRouter } from 'generated/routes/stats';
import { createRouter as createRequestsRouter } from 'generated/routes/requests';
import { createRouter as createPollsRouter } from 'generated/routes/polls';
import { createRouter as createNotificationsRouter } from 'generated/routes/notifications';
import {
  checkWordWatch,
  deleteWordWatch,
  getUnreadNotificationCount,
  listNotifications,
  listWordWatches,
  markNotificationsRead,
  setWordWatch,
  updateWordWatch,
} from '@app/controllers/notificationController';

export const noCache = (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('CDN-Cache-Control', 'no-store');
  next();
};

// `/up` serves deploy and health probes: cache and bound it. Postgres failure is 503/rollback-worthy; Elasticsearch is
// reported soft so a search outage does not restart the whole API.
const HEALTH_CACHE_MS = 5_000;
const HEALTH_PROBE_TIMEOUT_MS = 2_000;

interface HealthSnapshot {
  database: boolean;
  elasticsearch: boolean;
}

let cachedHealth: { at: number; snapshot: HealthSnapshot } | null = null;
let inFlightHealth: Promise<HealthSnapshot> | null = null;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('health probe timed out')), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

async function probeDatabase(): Promise<boolean> {
  if (!AppDataSource.isInitialized) return false;
  await AppDataSource.query('SELECT 1');
  return true;
}

async function probeElasticsearch(): Promise<boolean> {
  return elasticsearchClient.ping({}, { requestTimeout: HEALTH_PROBE_TIMEOUT_MS, maxRetries: 0 });
}

function checkHealth(): Promise<HealthSnapshot> {
  const now = Date.now();
  if (cachedHealth && now - cachedHealth.at < HEALTH_CACHE_MS) return Promise.resolve(cachedHealth.snapshot);
  if (inFlightHealth) return inFlightHealth;

  inFlightHealth = Promise.all([
    withTimeout(probeDatabase(), HEALTH_PROBE_TIMEOUT_MS).catch(() => false),
    withTimeout(probeElasticsearch(), HEALTH_PROBE_TIMEOUT_MS).catch(() => false),
  ])
    .then(([database, elasticsearch]) => {
      const snapshot: HealthSnapshot = { database, elasticsearch };
      cachedHealth = { at: Date.now(), snapshot };
      return snapshot;
    })
    .finally(() => {
      inFlightHealth = null;
    });

  return inFlightHealth;
}

const healthCheck: RequestHandler = async (_req, res) => {
  const { database, elasticsearch } = await checkHealth();
  res.status(database ? 200 : 503).json({
    status: database ? 'ok' : 'error',
    database: database ? 'up' : 'down',
    elasticsearch: elasticsearch ? 'up' : 'down',
    releaseSha: config.RELEASE_SHA,
  });
};

const magicLinkBanRedirect: RequestHandler = (req, res, next) => {
  const originalEnd = res.end.bind(res);
  res.end = ((...args: Parameters<typeof res.end>) => {
    const [chunk] = args;
    if (res.statusCode === 403 && chunk && typeof chunk !== 'function') {
      try {
        const str = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
        const body = JSON.parse(str);
        if (body?.code === 'BANNED_USER') {
          const callbackURL = (req.query.callbackURL as string) || '/';
          const sep = callbackURL.includes('?') ? '&' : '?';
          res.end = originalEnd;
          res.statusCode = 302;
          res.removeHeader('Content-Type');
          res.setHeader('Location', `${callbackURL}${sep}error=banned`);
          return originalEnd('');
        }
      } catch {
        // Non-JSON/ordinary successful auth responses are not the banned-user shape; leave them unchanged.
      }
    }
    return originalEnd(...args);
  }) as typeof res.end;
  next();
};

const SearchRoutes = createSearchRouter({
  search,
  getSearchStats,
  searchWords,
  searchMedia,
  identifyDictionaryWord,
  reverseDictionaryLookup,
  parseDictionarySentence,
  getDictionaryKanji,
  getDictionaryKanjiIndex,
  getDictionaryKanjiCustom,
  getDictionaryVocabulary,
  getGrammarIndex,
  getGrammarSearchable,
  getGrammarLesson,
});

const MediaRoutes = createMediaRouter({
  getEpisodeStats,
  getEpisodeWords,
  listMedia,
  createMedia,
  getMedia,
  updateMedia,
  deleteMedia,
  listEpisodes,
  createEpisode,
  getEpisode,
  updateEpisode,
  deleteEpisode,
  listSegments,
  createSegment,
  createSegmentsBatch,
  getSegment,
  getSegmentContext,
  updateSegment,
  listSegmentRevisions,
  restoreSegmentRevision,
  moderateEpisodeSegments,
});

const ActivityRoutes = createActivityRouter({
  listUserActivity,
  getUserActivityHeatmap,
  getUserActivityStats,
  listFamiliarMedia,
});

const CollectionsRoutes = createCollectionsRouter({
  listCollections,
  createCollection,
  getCollection,
  updateCollection,
  deleteCollection,
  addSegmentToCollection,
  updateCollectionSegment,
  removeSegmentFromCollection,
  searchCollectionSegments,
  getCollectionStats,
});

const AdminRoutes = createAdminRouter({
  getAdminOverview,
  listAdminReports,
  batchUpdateAdminReports,
  bulkUpdateAdminReports,
  bulkDeleteAdminReports,
  updateAdminReport,
  deleteAdminReport,
  getAnnouncement,
  updateAnnouncement,
  listAdminAuditLog,
  getAdminApiUsage,
  getAdminDictionaries,
  listAdminFeedback,
  updateAdminFeedback,
  getAdminUsersWithProviders,
  getAdminUser,
  deleteAdminUser,
  updateAdminUserRole,
  revokeAdminUserSessions,
  listTiers,
  getAdminUserQuota,
  updateAdminUserQuota,
  listAdminContentRequests,
  updateAdminContentRequest,
  mergeAdminContentRequest,
  listAdminPolls,
  createAdminPoll,
  updateAdminPoll,
  deleteAdminPoll,
  getAdminPatreonOverview,
  refreshAllAdminPatreonConnections,
  refreshAdminPatreonConnection,
  unlinkAdminPatreonConnection,
  listAdminEmails,
  getAdminEmail,
  resendAdminEmail,
  listAdminEmailSuppressions,
  liftAdminEmailSuppression,
  listAdminNotificationSettings,
  updateAdminNotificationSetting,
  previewAdminEmailTemplate,
  listAdminNotificationBroadcasts,
  sendAdminNotificationBroadcast,
  listAdminEmailBroadcasts,
  estimateAdminEmailBroadcast,
  createAdminEmailBroadcast,
  updateAdminEmailBroadcast,
  deleteAdminEmailBroadcast,
  testAdminEmailBroadcast,
  sendAdminEmailBroadcast,
  cancelAdminEmailBroadcast,
  uploadAdminEmailAsset,
});

const FeedbackRoutes = createFeedbackRouter({
  createFeedback,
  getFeedbackFormToken,
});

const EmailRoutes = createEmailRouter({
  unsubscribeFromEmail,
  getEmailPreferencesByToken,
  updateEmailPreferencesByToken,
});

const StatsRoutes = createStatsRouter({
  getStatsOverview,
  getCoveredWords,
  triggerCoveredWordsUpdate,
});

const RequestsRoutes = createRequestsRouter({
  listContentRequests,
  listMyContentRequests,
  createContentRequest,
  getContentRequestAllowance,
  previewContentRequest,
  withdrawContentRequest,
  voteContentRequest,
  unvoteContentRequest,
  boostContentRequest,
});

const PollsRoutes = createPollsRouter({
  listPolls,
  votePoll,
});

const NotificationsRoutes = createNotificationsRouter({
  listNotifications,
  getUnreadNotificationCount,
  markNotificationsRead,
  listWordWatches,
  setWordWatch,
  checkWordWatch,
  updateWordWatch,
  deleteWordWatch,
});

const UserRoutes = createUserRouter({
  getMe,
  getGrammarUsage,
  createUserApiKey,
  getPatreonConnection,
  startPatreonLink,
  completePatreonLink,
  unlinkPatreon,
  getTrackerConnection,
  startTrackerLink,
  completeTrackerLink,
  syncTrackerConnection,
  updateTrackerSettings,
  unlinkTracker,
  listUserDictionaries,
  updateUserDictionaries,
  deleteUserDictionary,
  reserveUserDictionaryUpload,
  completeUserDictionaryUpload,
  listExcludedMedia,
  addExcludedMedia,
  removeExcludedMedia,
  listFavoriteMedia,
  addFavoriteMedia,
  removeFavoriteMedia,
  clearFamiliarMedia,
  forgetFamiliarMedia,
  createUserReport,
  getUserPreferences,
  updateUserPreferences,
  deleteUserActivity,
  trackUserActivity,
  deleteUserActivityByDate,
  deleteUserActivityById,
  exportUserData,
});

const router = express.Router();

/** Publish the route template directly because Express instrumentation is a no-op on this ESM setup; otherwise
 * segment URLs have no bounded `http.route`. PostgreSQL instrumentation is unaffected. */
const setRouteTemplate =
  (path: string): RequestHandler =>
  (_req, _res, next) => {
    const rpcMetadata = getRPCMetadata(otelContext.active());
    if (rpcMetadata?.type === RPCType.HTTP) {
      rpcMetadata.route = path;
    }
    next();
  };

/** Collapse unknown `/v1/auth` paths to a known route set: raw paths on this unauthenticated surface allow unbounded
 * metric cardinality. Missing entries lose visibility, not safety; source them alongside the SDK auth spec. */
const AUTH_ROUTES: ReadonlySet<string> = new Set([
  '/v1/auth',
  '/v1/auth/admin/ban-user',
  '/v1/auth/admin/impersonate-user',
  '/v1/auth/admin/stop-impersonating',
  '/v1/auth/admin/unban-user',
  '/v1/auth/api-key/create',
  '/v1/auth/api-key/list',
  '/v1/auth/api-key/update',
  '/v1/auth/change-email',
  '/v1/auth/delete-user',
  '/v1/auth/get-session',
  '/v1/auth/list-sessions',
  '/v1/auth/magic-link/verify',
  '/v1/auth/revoke-other-sessions',
  '/v1/auth/revoke-session',
  '/v1/auth/revoke-sessions',
  '/v1/auth/sign-in/email-otp',
  '/v1/auth/sign-in/magic-link',
  '/v1/auth/sign-in/social',
  '/v1/auth/sign-out',
]);

// Routes with a variable segment, templated rather than listed.
const AUTH_ROUTE_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/v1\/auth\/callback\/[^/]+$/, '/v1/auth/callback/:provider'],
];

export function authRouteLabel(path: string): string {
  if (AUTH_ROUTES.has(path)) return path;
  for (const [pattern, template] of AUTH_ROUTE_PATTERNS) {
    if (pattern.test(path)) return template;
  }
  return '/v1/auth/*';
}

const setAuthRoute: RequestHandler = (req, _res, next) => {
  const rpcMetadata = getRPCMetadata(otelContext.active());
  if (rpcMetadata?.type === RPCType.HTTP) {
    rpcMetadata.route = authRouteLabel(req.path.split('?')[0] ?? req.path);
  }
  next();
};

for (const { method, path, middleware } of routeAuth) {
  router[method as 'get' | 'post' | 'patch' | 'put' | 'delete'](path, setRouteTemplate(path), middleware);
}

// Label public no-security routes directly; feedback gets a local limiter here because direct API callers bypass the
// frontend limiter.
router.get('/v1/admin/announcement', setRouteTemplate('/v1/admin/announcement'));
router.get('/v1/requests', setRouteTemplate('/v1/requests'));
router.get('/v1/polls', setRouteTemplate('/v1/polls'));
router.post('/v1/feedback', setRouteTemplate('/v1/feedback'), feedbackRateLimit);
router.get('/v1/feedback/token', setRouteTemplate('/v1/feedback/token'), feedbackRateLimit);
router.post('/v1/email/unsubscribe', setRouteTemplate('/v1/email/unsubscribe'), unsubscribeRateLimit);
// Keep preference/unsubscribe links on the same token limit; tokens are not secrets once forwarded.
router.get('/v1/email/preferences', setRouteTemplate('/v1/email/preferences'), unsubscribeRateLimit);
router.patch('/v1/email/preferences', setRouteTemplate('/v1/email/preferences'), unsubscribeRateLimit);

// Apply the search in-flight cap after auth and before the router so unauthorized requests do not consume slots and
// direct callers still have an admission limit.
const searchInFlightLimit = createInFlightLimit({ scope: 'search', max: config.SEARCH_MAX_INFLIGHT });
router.post(['/v1/search', '/v1/search/stats'], searchInFlightLimit);

router.use('/', SearchRoutes);
router.use('/', StatsRoutes);
router.use('/', RequestsRoutes);
router.use('/', PollsRoutes);
router.use('/', NotificationsRoutes);
router.use('/', MediaRoutes);
router.use('/', ActivityRoutes);
router.use('/', CollectionsRoutes);
router.use('/', AdminRoutes);
router.use('/', UserRoutes);
router.use('/', FeedbackRoutes);
router.use('/', EmailRoutes);

// Keep the exact-body HMAC callback outside session auth; undocumented provider retries mean 429s may lose events.
// Redirects need `noCache` to prevent cross-recipient leaks and only the global limiter, since scanners share reader
// egress addresses.
router.get(EMAIL_LINK_PATH, noCache, setRouteTemplate(EMAIL_LINK_PATH), handleEmailLinkClick);
router.get('/v1/email/assets/:assetId', setRouteTemplate('/v1/email/assets/:assetId'), serveEmailAsset);

router.post(WEBHOOK_SES_PATH, noCache, setRouteTemplate(WEBHOOK_SES_PATH), handleSesWebhook);
router.post(WEBHOOK_PATREON_PATH, noCache, setRouteTemplate(WEBHOOK_PATREON_PATH), handlePatreonWebhook);

// Streaming raw `.zip` upload for custom Yomitan dictionaries (task 48): mounted outside `express.json()` so large
// archives stream straight to disk without heap buffering.
router.post(
  USER_DICTIONARY_UPLOAD_PATH,
  noCache,
  setRouteTemplate(USER_DICTIONARY_UPLOAD_PATH),
  requireSessionAuth,
  uploadUserDictionary,
);

// Smart Search & User Vocabulary (task 56): internal session-only site routes (never exposed to public API / SDKs
// and never cached by Cloudflare/Nitro).
router.get(
  '/v1/user/connections/tracker/media',
  noCache,
  setRouteTemplate('/v1/user/connections/tracker/media'),
  requireSessionAuth,
  listTrackerMedia,
);
router.get(
  '/v1/user/vocabulary',
  noCache,
  setRouteTemplate('/v1/user/vocabulary'),
  requireSessionAuth,
  getVocabularyOverview,
);
router.get(
  '/v1/user/vocabulary/search',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/search'),
  requireSessionAuth,
  searchUserVocabulary,
);
router.patch(
  '/v1/user/vocabulary/derivations',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/derivations'),
  requireSessionAuth,
  updateDerivationGroups,
);
router.patch(
  '/v1/user/vocabulary/bootstrap',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/bootstrap'),
  requireSessionAuth,
  updateFrequencyBootstrap,
);
router.put(
  '/v1/user/vocabulary/level',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/level'),
  requireSessionAuth,
  updateStartLevel,
);
router.put(
  '/v1/user/vocabulary/marks/bulk',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/marks/bulk'),
  requireSessionAuth,
  bulkUpsertManualMarks,
);
router.get(
  '/v1/user/vocabulary/states',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/states'),
  requireSessionAuth,
  getVocabularyWordStates,
);
router.post(
  '/v1/user/vocabulary/states/lookup',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/states/lookup'),
  requireSessionAuth,
  lookupVocabularyWordStates,
);
router.post(
  '/v1/user/vocabulary/sentences',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/sentences'),
  requireSessionAuth,
  sentenceWordsRateLimit,
  findSentenceWords,
);
router.put(
  '/v1/user/vocabulary/marks/:wordId',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/marks/:wordId'),
  requireSessionAuth,
  upsertManualMark,
);
router.get(
  '/v1/user/vocabulary/word-sets',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/word-sets'),
  requireSessionAuth,
  listWordSets,
);
router.get(
  '/v1/user/vocabulary/word-sets/:setId/words',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/word-sets/:setId/words'),
  requireSessionAuth,
  getWordSetWords,
);
router.put(
  '/v1/user/vocabulary/word-sets/:setId',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/word-sets/:setId'),
  requireSessionAuth,
  updateWordSetSubscription,
);
router.post(
  '/v1/user/vocabulary/import/jiten',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/import/jiten'),
  requireSessionAuth,
  importJitenVocabulary,
);
router.post(
  '/v1/user/vocabulary/import/anki',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/import/anki'),
  requireSessionAuth,
  importAnkiChunk,
);
router.get(
  '/v1/user/vocabulary/import/anki/:importId',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/import/anki/:importId'),
  requireSessionAuth,
  getAnkiImport,
);
router.get(
  '/v1/user/vocabulary/unmatched',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/unmatched'),
  requireSessionAuth,
  listUnmatchedItems,
);
router.post(
  '/v1/user/vocabulary/unmatched/dismiss-non-words',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/unmatched/dismiss-non-words'),
  requireSessionAuth,
  dismissNonWordUnmatched,
);
router.delete(
  '/v1/user/vocabulary/sources/:source',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/sources/:source'),
  requireSessionAuth,
  deleteVocabularySource,
);
router.delete(
  '/v1/user/vocabulary/deleted-decks/:deckId',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/deleted-decks/:deckId'),
  requireSessionAuth,
  forgetDeletedDeck,
);
router.post(
  '/v1/user/vocabulary/aliases',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/aliases'),
  requireSessionAuth,
  upsertVocabularyAlias,
);
router.delete(
  '/v1/user/vocabulary',
  noCache,
  setRouteTemplate('/v1/user/vocabulary'),
  requireSessionAuth,
  resetUserVocabulary,
);
router.get(
  '/v1/user/vocabulary/words',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/words'),
  requireSessionAuth,
  listUserVocabularyWords,
);
router.get(
  '/v1/user/vocabulary/leeches',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/leeches'),
  requireSessionAuth,
  searchInFlightLimit,
  listLeechRescue,
);
const gridPath = '/v1/user/vocabulary/kanji';
router.post(gridPath, noCache, setRouteTemplate(gridPath), requireSessionAuth, searchInFlightLimit, saveKanjiStudy);
router.get(gridPath, noCache, setRouteTemplate(gridPath), requireSessionAuth, searchInFlightLimit, kanjiGrid);
const healthSyncPath = '/v1/user/vocabulary/card-health/sync';
router.post(
  healthSyncPath,
  noCache,
  setRouteTemplate(healthSyncPath),
  requireSessionAuth,
  searchInFlightLimit,
  syncCardHealth,
);
const rescueQuotaPath = '/v1/user/vocabulary/card-health/quota';
router.get(rescueQuotaPath, noCache, setRouteTemplate(rescueQuotaPath), requireSessionAuth, handleCardRescueQuota);
router.post(rescueQuotaPath, noCache, setRouteTemplate(rescueQuotaPath), requireSessionAuth, handleCardRescueQuota);
const healthVocabularyPath = '/v1/user/vocabulary/card-health/vocabulary';
router.get(
  healthVocabularyPath,
  noCache,
  setRouteTemplate(healthVocabularyPath),
  requireSessionAuth,
  handleCardHealthVocabulary,
);
router.post(
  '/v1/user/vocabulary/card-health/examples',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/card-health/examples'),
  requireSessionAuth,
  searchInFlightLimit,
  checkCardExamples,
);
router.post(
  '/v1/user/vocabulary/leeches/clips',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/leeches/clips'),
  requireSessionAuth,
  searchInFlightLimit,
  getLeechClips,
);
// Studying words on the site (task 73): internal session-only routes, like the vocabulary ones.
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
/** Declares the routes under a path, all with the same guards. The metrics know each one by its whole path. */
const routesUnder =
  (base: string, ...guards: RequestHandler[]) =>
  (method: Method, path: string, ...handlers: RequestHandler[]) =>
    router[method](base + path, noCache, setRouteTemplate(base + path), ...guards, ...handlers);
/** None of them has a cap of requests at once: a reader in the middle of a review can wait a moment, but not be refused. */
const study = routesUnder('/v1/user/study', requireSessionAuth);
/** Each stretch of a text keeps the parser busy for a second or two. */
const studyTextLimit = createInFlightLimit({ scope: 'study-text', max: 2 });
study('get', '', getStudy);
study('get', '/waiting', getStudyWaiting);
study('get', '/sample', getStudySample);
study('post', '/session', startStudySession);
study('post', '/ahead', getStudyAhead);
study('post', '/reviews', saveStudyReviews);
study('post', '/undo', undoStudyReview);
study('post', '/finish', finishStudySession);
study('patch', '/settings', patchStudySettings);
study('get', '/memory', getStudyMemory);
study('post', '/memory', fitStudyMemory);
study('post', '/more', askForMoreStudyWords);
study('get', '/reminder', getStudyReminder);
study('patch', '/reminder', patchStudyReminder);
study('get', '/rounds', getStudyRounds);
study('post', '/rounds', startStudyRounds);
study('post', '/rounds/more', extendStudyRounds);
study('delete', '/rounds', endStudyRounds);
study('post', '/decks', createStudyDeck);
study('put', '/decks', orderStudyDecks);
study('patch', '/decks/:id', updateStudyDeck);
study('delete', '/decks/:id', deleteStudyDeck);
study('post', '/decks/:id/restore', restoreStudyDeck);
study('post', '/decks/:id/sources', addStudySources);
study('put', '/decks/:id/sources', orderStudySources);
study('post', '/sources/count', countStudySources);
study('patch', '/sources/:id', updateStudySource);
study('delete', '/sources/:id', removeStudySource);
study('post', '/sources/:id/restore', restoreStudySource);
study('post', '/texts', startStudyText);
study('get', '/texts/:id', getStudyText);
study('post', '/texts/:id', studyTextLimit, addToStudyText);
study('get', '/listen', getStudyListen);
study('get', '/sentence', getStudySentence);
study('post', '/cards', addStudyCards);
study('patch', '/cards', editStudyCard);
study('post', '/cards/actions', actOnStudyCards);
study('post', '/cards/deck', changeStudyDeck);
study('get', '/export', exportStudy);
study('post', '/scenes', getStudyScenes);
study('get', '/cards', listStudyCards);
study('get', '/cards/keys', listStudyCardKeys);
study('get', '/cards/detail', getStudyCard);
study('get', '/stats', getStudyStats);
study('get', '/stats/cards', getCardStats);
study('get', '/stats/history', getStudyHistory);
study('delete', '/history', forgetStudyHistory);
study('post', '/history/restore', restoreStudyHistory);
study('get', '/stats/calendar', getStudyCalendar);
study('get', '/stats/known', getStudyWordsKnown);
study('get', '/stats/answers', listStudyAnswers);
study('get', '/catch-up', getStudyCatchUp);
study('post', '/dates/preview', previewStudyDates);
study('post', '/dates', moveStudyDates);
study('post', '/dates/:id/undo', undoStudyDates);
study('post', '/imports', startStudyImport);
study('get', '/imports', listStudyImports);
study('get', '/imports/:id', getStudyImport);
study('delete', '/imports/:id', cancelStudyImport);
study('post', '/imports/:id/cards', addStudyImportCards);
study('post', '/imports/:id/check', checkStudyImport);
study('post', '/imports/:id/apply', applyStudyImport);
study('post', '/imports/:id/undo', undoStudyImport);
study('get', '/note-types/:id', getStudyNoteType);
/** Each delivery is up to 10 MB in memory until it is saved, and a device sends one after another. */
const ownFilesInFlightLimit = createInFlightLimit({ scope: 'study-files', max: 8 });
study('get', '/files', getOwnFiles);
study('get', '/files/missing', listMissingFiles);
study(
  'post',
  '/files',
  ownFilesInFlightLimit,
  ownFilesRateLimit,
  // The largest one there can be and the line that says which it is.
  express.raw({ type: 'application/octet-stream', limit: '11mb' }),
  saveStudyFiles,
);
study('delete', '/files', deleteStudyFiles);

// The welcome of a new account.
const welcome = routesUnder('/v1/user/welcome', requireSessionAuth, searchInFlightLimit);
welcome('get', '', getWelcome);
welcome('post', '/test', saveWelcomeTest);
welcome('post', '/zero', saveWelcomeZero);
welcome('post', '/undo', undoWelcomeTest);
welcome('get', '/brought', getWordsBrought);

// The reader's linked Ankis, for the pages of the site.
const anki = routesUnder('/v1/user/anki', requireSessionAuth);
anki('get', '', getAnkiLinks);
anki('get', '/code', ankiCodeRateLimit, getAnkiCode);
anki('post', '/code', ankiCodeRateLimit, answerAnkiCode);
anki('delete', '/links/:id', deleteAnkiLink);
anki('put', '/words', saveAnkiWords);
anki('put', '/history', askAnkiHistory);
anki('delete', '/history', forgetAnkiHistory);
anki('post', '/notes', sendAnkiNote);
anki('delete', '/notes/:id', deleteAnkiNote);
anki('get', '/own', getOwnDeck);
anki('put', '/own', saveOwnDeck);
anki('get', '/own/cards', listCardsLackingNote);
anki('post', '/own/notes', saveOwnDeckNotes);
anki('get', '/deck', getAnkiDeck);
anki('put', '/deck', chooseAnkiDeck);
anki('patch', '/deck', resumeAnkiDeck);
anki('post', '/deck/keep', keepAnkiDeck);
anki('delete', '/deck/kept/:id', leaveKeptScenes);
anki('post', '/deck/session', startAnkiDeckSession);
anki('post', '/deck/reviews', saveAnkiDeckReviews);
anki('post', '/deck/undo', undoAnkiDeckReview);
anki('post', '/deck/done', endAnkiDeckSession);
// Asked for by the card host, on the web server. Outside /v1 because the site lets browsers reach all of that.
router.post('/internal/anki/file', noCache, setRouteTemplate('/internal/anki/file'), getAnkiDeckFile);

// The Anki add-on, with the key of the Anki it works in. Linking has none yet: a code of a few minutes stands for it.
const addon = routesUnder('/v1/addon', ...requireAnkiAddon);
/** Each delivery of files is 10 MB in memory until it is saved, and an Anki could send all of its day at once. */
const ankiFilesInFlightLimit = createInFlightLimit({ scope: 'anki-files', max: 16 });
const linking = routesUnder('/v1/addon/link');
linking('post', '', ankiLinkRateLimit, startAnkiLink);
linking('post', '/claim', claimAnkiLink);
addon('delete', '/link', endAnkiLink);
addon('get', '/state', getAddonState);
addon('put', '/collection', saveAnkiCollection);
addon('post', '/notes/claim', claimAnkiNotes);
addon('post', '/notes/done', finishAnkiNotes);
addon('post', '/imports', startAnkiHistory);
addon('post', '/imports/:id/cards', addAnkiHistoryCards);
addon('post', '/imports/:id/check', endAnkiHistory);
addon('post', '/words', importAnkiWords);
addon('get', '/words/:importId', getAnkiImport);
addon('post', '/reviews', saveAnkiReviews);
addon('post', '/scenes', searchInFlightLimit, getAnkiScenes);
addon('post', '/swaps', countAnkiSwap);
addon('post', '/own/claim', claimOwnCards);
addon('post', '/own/done', finishOwnCards);
addon('post', '/deck/answers/claim', claimDeckAnswers);
addon('post', '/deck/answers/done', finishDeckAnswers);
addon('post', '/deck/plan', planAddonDeck);
addon('put', '/deck/cards', saveDeckCards);
addon(
  'post',
  '/deck/files',
  ankiFilesInFlightLimit,
  ankiFilesRateLimit,
  // Their 10 MB and the line that names them.
  express.raw({ type: 'application/octet-stream', limit: '11mb' }),
  saveDeckFiles,
);
addon('get', '/kept', getKept);
addon('post', '/kept/notes', saveKeptNotes);
addon('post', '/kept/done', endKeptNotes);
addon(
  'post',
  '/kept/files',
  ankiFilesInFlightLimit,
  ankiFilesRateLimit,
  express.raw({ type: 'application/octet-stream', limit: '11mb' }),
  saveKeptFiles,
);
addon('put', '/deck', saveDeck);
addon('put', '/deck/list', saveDeckListing);
addon('post', '/deck/log', planDeckLog);
addon('put', '/deck/log', saveDeckLog);
router.get(
  '/v1/user/vocabulary/export',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/export'),
  requireSessionAuth,
  exportUserVocabulary,
);
router.post(
  '/v1/user/vocabulary/import/text',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/import/text'),
  requireSessionAuth,
  importTextVocabulary,
);
router.post(
  '/v1/user/vocabulary/import/jpdb',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/import/jpdb'),
  requireSessionAuth,
  importJpdbVocabulary,
);
router.post(
  '/v1/user/vocabulary/import/wanikani',
  noCache,
  setRouteTemplate('/v1/user/vocabulary/import/wanikani'),
  requireSessionAuth,
  importWaniKaniVocabulary,
);
router.post(
  '/v1/search/comprehension',
  noCache,
  setRouteTemplate('/v1/search/comprehension'),
  requireSessionAuth,
  searchInFlightLimit,
  searchWithComprehension,
);
router.post(
  '/v1/search/comprehension/counts',
  noCache,
  setRouteTemplate('/v1/search/comprehension/counts'),
  requireSessionAuth,
  searchInFlightLimit,
  getComprehensionCounts,
);
router.post(
  '/v1/search/comprehension/media',
  noCache,
  setRouteTemplate('/v1/search/comprehension/media'),
  requireSessionAuth,
  searchInFlightLimit,
  getMediaComprehension,
);
// These two go without the limit of the searches: what they say of the reader comes from memory. The catalogue asks
// Elasticsearch only for the figures of a title just added, with a limit of its own (`fillCatalogStats`).
router.post(
  '/v1/search/comprehension/media/catalog',
  noCache,
  setRouteTemplate('/v1/search/comprehension/media/catalog'),
  requireSessionAuth,
  listMediaForReader,
);
router.post(
  '/v1/search/comprehension/media/coverage',
  noCache,
  setRouteTemplate('/v1/search/comprehension/media/coverage'),
  requireSessionAuth,
  getMediaCoverage,
);
router.post(
  '/v1/search/comprehension/media/episodes',
  noCache,
  setRouteTemplate('/v1/search/comprehension/media/episodes'),
  requireSessionAuth,
  searchInFlightLimit,
  getMediaEpisodeComprehension,
);
router.post(
  '/v1/search/comprehension/media/episode-impact',
  noCache,
  setRouteTemplate('/v1/search/comprehension/media/episode-impact'),
  requireSessionAuth,
  searchInFlightLimit,
  getMediaEpisodeImpact,
);

router.get(
  '/v1/media/:publicId/grammar-insights',
  setRouteTemplate('/v1/media/:publicId/grammar-insights'),
  searchInFlightLimit,
  mediaGrammar,
);
router.get(
  '/v1/media/:publicId/similar',
  setRouteTemplate('/v1/media/:publicId/similar'),
  searchInFlightLimit,
  mediaSimilar,
);
router.get(
  '/v1/media/:publicId/reference-insights',
  setRouteTemplate('/v1/media/:publicId/reference-insights'),
  searchInFlightLimit,
  referenceInsights,
);
router.get(
  '/v1/dictionary/kanji/:character/sentences',
  setRouteTemplate('/v1/dictionary/kanji/:character/sentences'),
  searchInFlightLimit,
  kanjiPageSentences,
);
router.post(
  '/v1/search/comprehension/media/:publicId/insights',
  noCache,
  setRouteTemplate('/v1/search/comprehension/media/:publicId/insights'),
  requireSessionAuth,
  searchInFlightLimit,
  personalInsights,
);

// Async coverage scan endpoints (admin-only) so full 100k-word rescans never hit reverse-proxy 504 timeouts.
router.post(
  '/v1/stats/covered-words/update/start',
  noCache,
  setRouteTemplate('/v1/stats/covered-words/update/start'),
  requireSessionAuth,
  enforceSessionAdmin,
  startCoveredWordsUpdate,
);
router.get(
  '/v1/stats/covered-words/update/status',
  noCache,
  setRouteTemplate('/v1/stats/covered-words/update/status'),
  requireSessionAuth,
  enforceSessionAdmin,
  getCoveredWordsUpdateStatus,
);

// The switch for what the add-on puts into the Ankis of all the readers.
router.get(
  '/v1/admin/anki',
  noCache,
  setRouteTemplate('/v1/admin/anki'),
  requireSessionAuth,
  enforceSessionAdmin,
  getAdminAnki,
);
router.put(
  '/v1/admin/anki',
  noCache,
  setRouteTemplate('/v1/admin/anki'),
  requireSessionAuth,
  enforceSessionAdmin,
  setAdminAnki,
);

// Browser-scoped admin tier preview (simulate free or another tier without altering accounts or admin access).
router.get(
  '/v1/admin/tier-preview',
  noCache,
  setRouteTemplate('/v1/admin/tier-preview'),
  requireSessionAuth,
  enforceSessionAdmin,
  getAdminTierPreview,
);
router.post(
  '/v1/admin/tier-preview',
  noCache,
  setRouteTemplate('/v1/admin/tier-preview'),
  requireSessionAuth,
  enforceSessionAdmin,
  setAdminTierPreview,
);

// What our model changed or doubts in the words of each title, for an admin to look through and put right.
const saidWords = routesUnder('/v1/admin/said-words', requireSessionAuth, enforceSessionAdmin);
saidWords('get', '', getSaidWords);
saidWords('post', '', setSaidWord);
saidWords('get', '/titles', getModelTitles);
saidWords('get', '/titles/progress', getModelProgress);
saidWords('post', '/titles/run', runModel);
saidWords('post', '/titles/stop', stopModel);

export function mountRoutes(app: Application): Application {
  app.get('/up', noCache, healthCheck);

  // Before the auth handlers: the session they answer with says whether the reader has Plus.
  app.use(attachAdminTierPreviewContext);

  // Tighter per-IP limit on the auth surface (scoped before the auth handlers).
  app.use('/v1/auth', authRateLimit);

  // Bind sign-in codes to the requesting browser before better-auth counts failed attempts.
  app.use(loginCodeBinding);

  // Mount address limiting before the application ceiling and keep both out of local routes. The order prevents garbage
  // requests from draining the global mail budget; both return 429 with `Retry-After`.
  if (getAppEnvironment(config.ENVIRONMENT) !== APP_ENVIRONMENT.LOCAL) {
    app.post('/v1/auth/sign-in/magic-link', signInAddressRateLimit, signInGlobalRateLimit);
  }

  app.all(
    '/v1/auth/magic-link/verify',
    noCache,
    setRouteTemplate('/v1/auth/magic-link/verify'),
    magicLinkBanRedirect,
    invalidateAuthCachesAfterMutation,
    toNodeHandler(auth),
  );
  app.all('/v1/auth', noCache, setRouteTemplate('/v1/auth'), invalidateAuthCachesAfterMutation, toNodeHandler(auth));
  app.all('/v1/auth/*splat', noCache, setAuthRoute, invalidateAuthCachesAfterMutation, toNodeHandler(auth));
  app.use('/', router);
  return app;
}

export {
  router,
  MediaRoutes,
  SearchRoutes,
  StatsRoutes,
  RequestsRoutes,
  PollsRoutes,
  NotificationsRoutes,
  ActivityRoutes,
  CollectionsRoutes,
  AdminRoutes,
  UserRoutes,
  FeedbackRoutes,
  EmailRoutes,
};
