import {
  mdiChartBar,
  mdiChartBoxOutline,
  mdiMovieOpenOutline,
  mdiSchoolOutline,
  mdiThumbUpOutline,
  mdiTranslate,
} from '@mdi/js';

export interface NavMenuItem {
  /** `navbar.buttons.<key>` names it, `navbar.descriptions.<key>` describes it. */
  key: string;
  icon: string;
  /** A site path, made locale-aware by the caller. */
  to: string;
  testId: string;
  /** Marked with a dot while an open poll waits for the reader's vote. */
  pollDot?: boolean;
}

export interface NavMenuGroup {
  /** `navbar.menu.<key>`. */
  key: string;
  items: NavMenuItem[];
}

/**
 * The header's dropdowns, shared by the desktop menu and the phone drawer. Blog, About, Supporters and API stay
 * outside them.
 */
export const NAV_MENU: NavMenuGroup[] = [
  {
    key: 'learn',
    items: [
      { key: 'learn', icon: mdiSchoolOutline, to: '/learn', testId: 'nav-learn' },
      { key: 'kanji', icon: mdiTranslate, to: '/kanji', testId: 'nav-kanji' },
    ],
  },
  {
    key: 'explore',
    items: [
      { key: 'media', icon: mdiMovieOpenOutline, to: '/media', testId: 'nav-catalog' },
      { key: 'stats', icon: mdiChartBar, to: '/stats', testId: 'nav-stats' },
    ],
  },
  {
    key: 'community',
    items: [
      { key: 'requests', icon: mdiThumbUpOutline, to: '/requests', testId: 'nav-requests' },
      { key: 'polls', icon: mdiChartBoxOutline, to: '/polls', testId: 'nav-polls', pollDot: true },
    ],
  },
];
