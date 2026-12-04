import type { SitemapUrlInput } from '#sitemap/types';
import { grammarDirectory } from '~~/server/utils/grammarDirectory';
import { getSitemapLocale, localizeSitemapPath } from './utils';

// The grammar index of every level that has lessons, in every language, and each lesson (task 57). Lessons are
// English for now and every other language's copy names the English one canonical (canonical.ts), so they are
// listed in the English sitemap only. Read through the cached grammar directory, so a sitemap build costs the
// backend nothing it has not answered already today.
export default defineSitemapEventHandler(async (event) => {
  const locale = getSitemapLocale(event);
  const directory = await grammarDirectory();
  const levels = [...new Set(directory.map((entry) => entry.level))];

  const urls: SitemapUrlInput[] = [];
  for (const level of levels) {
    if (level !== 'N5') {
      urls.push({ loc: localizeSitemapPath(`/grammar/${level.toLowerCase()}`, locale), changefreq: 'monthly' });
    }
    if (locale !== 'en') continue;
    for (const entry of directory.filter((item) => item.level === level)) {
      // The raw name: @nuxtjs/sitemap applies encodeURI itself.
      urls.push({
        loc: localizeSitemapPath(`/grammar/${entry.name}`, locale),
        changefreq: 'monthly',
        _i18nTransform: false,
      });
    }
  }
  return urls;
});
