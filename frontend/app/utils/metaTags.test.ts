import { describe, expect, test } from 'vitest';
import { buildMediaMetaTags, buildTitleOverviewMetaTags } from './metaTags';
import {
  expectedMediaMeta,
  formatMediaMetaNumber,
  mediaMetaCases,
  mediaMetaI18n,
} from '../../test/media-meta-fixtures';

describe('buildMediaMetaTags', () => {
  test.each(mediaMetaCases)('$label', ({ totalResults, episodeHits, episode, bannerUrl, locale, description }) => {
    mediaMetaI18n.locale.value = locale ?? 'en';
    expect(
      buildMediaMetaTags(
        {
          name: 'Bocchi',
          bannerUrl,
          origin: 'https://nadeshiko.test',
          totalResults,
          episodeHits,
          episode: episode ?? null,
        },
        mediaMetaI18n.t,
        formatMediaMetaNumber,
      ),
    ).toEqual(expectedMediaMeta(description, bannerUrl, locale));
  });
});

describe('buildTitleOverviewMetaTags', () => {
  const en: Record<string, string> = {
    'seo.mediaOverview.title': '{title}: Japanese difficulty & speech speed',
    'seo.mediaOverview.statsTitle': '{title}: Japanese difficulty & vocabulary stats',
    'seo.mediaOverview.description': '{title} in Japanese: {facts}. Browse every sentence with audio and translations.',
    'seo.mediaOverview.difficulty': 'difficulty {value}',
    'seo.mediaOverview.speed': 'speech speed {value}/10',
    'mediaInsights.band1': 'Easy',
    'mediaInsights.band2': 'Intermediate',
    'mediaInsights.band3': 'Hard',
    'mediaInsights.stats': 'Statistics',
    'animeList.sentenceCount': 'sentences',
  };
  const t = (key: string, params: Record<string, string | number> = {}) =>
    (en[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]));
  const formatNumber = (n: number) => n.toLocaleString('en-US');
  const formatDecimal = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 1 });
  const base = { title: 'Frieren', unitLabel: 'Episodes', episodeCount: 28, sentenceCount: 12345 };
  const description = (tags: ReturnType<typeof buildTitleOverviewMetaTags>) =>
    tags.meta.find((tag) => 'name' in tag && tag.name === 'description')?.content;

  test('leads with difficulty and speech speed on the overview', () => {
    const tags = buildTitleOverviewMetaTags(
      { ...base, statistics: false, difficultyScore: 5.24, difficultyBand: 2, speechSpeed: 6 },
      t,
      formatNumber,
      formatDecimal,
    );
    expect(tags.title).toBe('Frieren: Japanese difficulty & speech speed');
    expect(description(tags)).toBe(
      'Frieren in Japanese: difficulty 5.2/10 (Intermediate) · speech speed 6/10 · 12,345 sentences · 28 Episodes. Browse every sentence with audio and translations.',
    );
    expect(tags.meta).toContainEqual({
      property: 'og:title',
      content: 'Frieren: Japanese difficulty & speech speed | Nadeshiko',
    });
  });

  test('uses the stats headline and the episode-figure band when the title has no score', () => {
    const tags = buildTitleOverviewMetaTags(
      { ...base, statistics: true, difficultyScore: null, difficultyBand: 3, speechSpeed: null },
      t,
      formatNumber,
      formatDecimal,
    );
    expect(tags.title).toBe('Frieren: Japanese difficulty & vocabulary stats');
    expect(description(tags)).toContain('difficulty Hard · 12,345 sentences');
    expect(description(tags)).not.toContain('speech speed');
  });

  test('keeps the plain headline when neither difficulty nor speed is known', () => {
    const overview = buildTitleOverviewMetaTags({ ...base, statistics: false }, t, formatNumber, formatDecimal);
    expect(overview.title).toBe('Frieren · Episodes');
    expect(description(overview)).toBe(
      'Frieren in Japanese: 12,345 sentences · 28 Episodes. Browse every sentence with audio and translations.',
    );
    const stats = buildTitleOverviewMetaTags(
      { ...base, statistics: true, episodeCount: 0 },
      t,
      formatNumber,
      formatDecimal,
    );
    expect(stats.title).toBe('Frieren · Statistics');
    expect(description(stats)).not.toContain('Episodes');
  });
});
