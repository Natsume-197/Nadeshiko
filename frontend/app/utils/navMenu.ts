import {
  mdiFormatListBulletedSquare,
  mdiBookCheckOutline,
  mdiHeartPulse,
  mdiIdeogramCjkVariant,
  mdiSync,
  mdiChartBar,
  mdiChartBoxOutline,
  mdiInformationOutline,
  mdiMovieOpenOutline,
  mdiNewspaperVariantOutline,
  mdiSchoolOutline,
  mdiThumbUpOutline,
  mdiTranslate,
} from '@mdi/js';

export interface NavMenuItem {
  /** `navbar.buttons.<key>` names it, `navbar.descriptions.<key>` describes it. */
  key: string;
  icon: string;
  /** Localize internal routes only. */
  to: string;
  testId: string;
  /** Marked with a dot while an open poll waits for the reader's vote. */
  pollDot?: boolean;
}

interface NavSection {
  title?: string;
  items: NavMenuItem[];
}

export type NavMenuGroup = {
  /** `navbar.menu.<key>`. */
  key: string;
  to?: string;
} & ({ items: NavMenuItem[]; sections?: never } | { sections: NavSection[]; items?: never });

export function menuSections(group: NavMenuGroup): NavSection[] {
  return group.sections ?? [{ items: group.items }];
}

/** Shared by the desktop dropdowns and the phone drawer. */
const explore: NavMenuGroup = {
  key: 'explore',
  sections: [
    {
      title: 'content',
      items: [
        { key: 'media', icon: mdiMovieOpenOutline, to: '/media', testId: 'nav-catalog' },
        { key: 'stats', icon: mdiChartBar, to: '/stats', testId: 'nav-stats' },
      ],
    },
    {
      title: 'resources',
      items: [
        { key: 'kanji', icon: mdiTranslate, to: '/kanji', testId: 'nav-kanji' },
        { key: 'learn', icon: mdiSchoolOutline, to: '/learn', testId: 'nav-learn' },
      ],
    },
  ],
};

const community: NavMenuGroup = {
  key: 'community',
  sections: [
    {
      title: 'community',
      items: [
        { key: 'requests', icon: mdiThumbUpOutline, to: '/requests', testId: 'nav-requests' },
        { key: 'polls', icon: mdiChartBoxOutline, to: '/polls', testId: 'nav-polls', pollDot: true },
      ],
    },
    {
      title: 'project',
      items: [
        { key: 'blog', icon: mdiNewspaperVariantOutline, to: '/blog', testId: 'nav-blog' },
        { key: 'about', icon: mdiInformationOutline, to: '/about', testId: 'nav-about' },
      ],
    },
  ],
};

const studio: NavMenuGroup = {
  key: 'studio',
  sections: [
    {
      title: 'library',
      items: [
        { key: 'myVocabulary', icon: mdiBookCheckOutline, to: '/studio/vocabulary', testId: 'nav-studio-vocabulary' },
        { key: 'myKanji', icon: mdiIdeogramCjkVariant, to: '/kanji?view=progress', testId: 'nav-studio-kanji' },
        { key: 'collections', icon: mdiFormatListBulletedSquare, to: '/user/collections', testId: 'nav-collections' },
      ],
    },
    {
      title: 'anki',
      items: [
        { key: 'cardHealth', icon: mdiHeartPulse, to: '/studio/card-health', testId: 'nav-studio-health' },
        { key: 'anki', icon: mdiSync, to: '/studio/anki', testId: 'nav-anki' },
      ],
    },
  ],
};

const guestStudio: NavMenuGroup = { key: 'studio', to: '/mining', items: [] };

export function navMenu(signedIn: boolean) {
  return [explore, signedIn ? studio : guestStudio, community];
}

export const NAV_MENU = navMenu(false);
