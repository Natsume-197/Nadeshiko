import type { AdminOverview } from '@brigadasos/nadeshiko-sdk';
import {
  mdiAccountGroupOutline,
  mdiBookOpenPageVariantOutline,
  mdiCalendarSyncOutline,
  mdiCardsOutline,
  mdiChartBar,
  mdiCommentTextOutline,
  mdiEmailOutline,
  mdiHeartOutline,
  mdiHistory,
  mdiOpenInNew,
  mdiChartBoxOutline,
  mdiShieldCrownOutline,
  mdiSend,
  mdiThumbUpOutline,
} from '@mdi/js';
import { handleApiError } from '~/utils/apiError';

/** The same four sections as the admin side menu, in the same order. */
/** Each admin page keeps one icon colour everywhere it appears (menu, home, KPIs), so it is recognised at a
 * glance. The palette steps are re-pointed per theme (themePalette.js), so one class reads on light and dark. */
const ADMIN_ICON_TONES: Record<string, string> = {
  overview: 'text-brand',
  reports: 'text-red-500',
  feedback: 'text-violet-500',
  requests: 'text-amber-500',
  users: 'text-sky-500',
  patreon: 'text-pink-500',
  patrons: 'text-pink-500',
  usage: 'text-emerald-500',
  send: 'text-orange-500',
  automatic: 'text-yellow-500',
  emails: 'text-blue-500',
  audit: 'text-indigo-500',
  dictionaries: 'text-teal-500',
  anki: 'text-cyan-500',
  'status-page': 'text-lime-500',
};

export function adminIconTone(id: string): string {
  return ADMIN_ICON_TONES[id] ?? 'text-ink-faint';
}

export type AdminCategoryId = 'inbox' | 'people' | 'communication' | 'system';

export interface AdminDirectoryBadge {
  /** Formatted with the reader's locale; ignored when `key` is set. */
  count?: number;
  key?: string;
  tone: 'brand' | 'warning' | 'danger' | 'success' | 'neutral';
}

export interface AdminDirectoryItem {
  id: string;
  category: AdminCategoryId;
  titleKey: string;
  descriptionKey: string;
  icon: string;
  /** Locale-relative app path, or an absolute URL when `external` is set. */
  to: string;
  external?: boolean;
  badge?: (overview: AdminOverview | null) => AdminDirectoryBadge | null;
}

export const ADMIN_CATEGORIES: readonly { id: AdminCategoryId; labelKey: string }[] = [
  { id: 'inbox', labelKey: 'adminLayout.sections.inbox' },
  { id: 'people', labelKey: 'adminLayout.sections.people' },
  { id: 'communication', labelKey: 'adminLayout.sections.communication' },
  { id: 'system', labelKey: 'adminLayout.sections.system' },
] as const;

export const ADMIN_DIRECTORY_ITEMS: readonly AdminDirectoryItem[] = [
  {
    id: 'reports',
    category: 'inbox',
    titleKey: 'accountSettings.tabs.reports',
    descriptionKey: 'adminDashboard.items.reportsDesc',
    icon: mdiShieldCrownOutline,
    to: '/admin/reports',
    badge: (o) => (o && o.reports.open > 0 ? { count: o.reports.open, tone: 'brand' } : null),
  },
  {
    id: 'feedback',
    category: 'inbox',
    titleKey: 'adminFeedback.title',
    descriptionKey: 'adminDashboard.items.feedbackDesc',
    icon: mdiCommentTextOutline,
    to: '/admin/feedback',
    badge: (o) => (o?.feedback?.open ? { count: o.feedback.open, tone: 'brand' } : null),
  },
  {
    id: 'requests',
    category: 'inbox',
    titleKey: 'requests.admin.tab',
    descriptionKey: 'adminDashboard.items.requestsDesc',
    icon: mdiThumbUpOutline,
    to: '/admin/requests',
    badge: (o) =>
      o && o.requests.open > 0
        ? { count: o.requests.open, tone: o.requests.boostedOpen > 0 ? 'warning' : 'brand' }
        : null,
  },
  {
    id: 'users',
    category: 'people',
    titleKey: 'accountSettings.tabs.users',
    descriptionKey: 'adminDashboard.items.usersDesc',
    icon: mdiAccountGroupOutline,
    to: '/admin/users',
    badge: (o) => (o ? { count: o.users.total, tone: 'neutral' } : null),
  },
  {
    id: 'patreon',
    category: 'people',
    titleKey: 'adminDashboard.items.patreonTitle',
    descriptionKey: 'adminDashboard.items.patreonDesc',
    icon: mdiHeartOutline,
    to: '/admin/patreon',
    badge: (o) => (o && o.users.activePatrons > 0 ? { count: o.users.activePatrons, tone: 'success' } : null),
  },
  {
    id: 'usage',
    category: 'people',
    titleKey: 'adminUsage.title',
    descriptionKey: 'adminDashboard.items.usageDesc',
    icon: mdiChartBar,
    to: '/admin/usage',
  },
  {
    id: 'send',
    category: 'communication',
    titleKey: 'adminMessages.sendTitle',
    descriptionKey: 'adminDashboard.items.sendDesc',
    icon: mdiSend,
    to: '/admin/send',
    badge: (o) => (o?.announcement.active ? { key: 'adminDashboard.status.bannerActive', tone: 'warning' } : null),
  },
  {
    id: 'polls',
    category: 'communication',
    titleKey: 'polls.admin.title',
    descriptionKey: 'adminDashboard.items.pollsDesc',
    icon: mdiChartBoxOutline,
    to: '/admin/polls',
  },
  {
    id: 'automatic',
    category: 'communication',
    titleKey: 'adminMessages.automaticTitle',
    descriptionKey: 'adminDashboard.items.automaticDesc',
    icon: mdiCalendarSyncOutline,
    to: '/admin/automatic',
  },
  {
    id: 'emails',
    category: 'communication',
    titleKey: 'adminEmails.title',
    descriptionKey: 'adminDashboard.items.emailsDesc',
    icon: mdiEmailOutline,
    to: '/admin/emails',
    badge: (o) => {
      const problems = (o?.emails?.failed ?? 0) + (o?.emails?.bounced ?? 0);
      return problems > 0 ? { count: problems, tone: o?.emails?.failed ? 'danger' : 'warning' } : null;
    },
  },
  {
    id: 'audit',
    category: 'system',
    titleKey: 'adminAudit.title',
    descriptionKey: 'adminDashboard.items.auditDesc',
    icon: mdiHistory,
    to: '/admin/audit',
  },
  {
    id: 'dictionaries',
    category: 'system',
    titleKey: 'adminDictionaries.title',
    descriptionKey: 'adminDashboard.items.dictionariesDesc',
    icon: mdiBookOpenPageVariantOutline,
    to: '/admin/dictionaries',
  },
  {
    id: 'anki',
    category: 'system',
    titleKey: 'adminAnki.title',
    descriptionKey: 'adminDashboard.items.ankiDesc',
    icon: mdiCardsOutline,
    to: '/admin/anki',
    badge: (o) => (o?.anki?.onHold ? { key: 'adminAnki.stopped', tone: 'danger' } : null),
  },
  {
    id: 'status-page',
    category: 'system',
    titleKey: 'adminDashboard.items.statusTitle',
    descriptionKey: 'adminDashboard.items.statusDesc',
    icon: mdiOpenInNew,
    to: 'https://status.nadeshiko.co',
    external: true,
  },
];

/** Live counts for the dashboard badges; refetched each time the dashboard mounts. */
export function useAdminOverview() {
  const {
    data: overview,
    status,
    refresh,
  } = useLazyAsyncData(
    'admin-overview',
    async () => {
      try {
        return await useNadeshikoSdk().getAdminOverview();
      } catch (error) {
        handleApiError('admin:overview-fetch-failed', error);
        return null;
      }
    },
    { server: false, default: () => null },
  );

  const isLoading = computed(() => status.value === 'pending');

  return { overview, isLoading, refresh };
}
