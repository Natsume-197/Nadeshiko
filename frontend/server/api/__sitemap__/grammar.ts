import type { SitemapUrlInput } from '#sitemap/types';
import { getSitemapLocale, localizeSitemapPath } from './utils';

interface GrammarIndex {
  levels: Array<{ level: string; points: number }>;
  units: Array<{ points: Array<{ slug: string }> }>;
}

// The grammar index of every level that has lessons, and each lesson (task 57). Read through our own cached
// `/api/grammar`, so a sitemap build costs the backend nothing it has not answered already today.
export default defineSitemapEventHandler(async (event) => {
  const locale = getSitemapLocale(event);
  const first = await $fetch<GrammarIndex>('/api/grammar', { query: { level: 'N5' } });
  const levels = first.levels.filter((l) => l.points > 0).map((l) => l.level);
  const indexes = await Promise.all(
    levels.map((level) => (level === 'N5' ? first : $fetch<GrammarIndex>('/api/grammar', { query: { level } }))),
  );

  const urls: SitemapUrlInput[] = [];
  levels.forEach((level, i) => {
    if (level !== 'N5') {
      urls.push({ loc: localizeSitemapPath(`/grammar?level=${level.toLowerCase()}`, locale), changefreq: 'monthly' });
    }
    for (const unit of indexes[i]?.units ?? []) {
      for (const point of unit.points) {
        urls.push({
          loc: localizeSitemapPath(`/grammar/${point.slug}`, locale),
          changefreq: 'monthly',
          _i18nTransform: false,
        });
      }
    }
  });
  return urls;
});
