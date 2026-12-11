import { describe, expect, it } from 'vitest';
import { applyCrawlDelay } from './robotsCrawlDelay';

describe('applyCrawlDelay', () => {
  it('injects Crawl-delay into the Bingbot/YandexBot/Baiduspider group without altering other groups', () => {
    const input = [
      '# START nuxt-robots (indexable)',
      'User-agent: *',
      'Disallow: /api/',
      '',
      'User-agent: Bingbot',
      'User-agent: YandexBot',
      'User-agent: Baiduspider',
      'Disallow: /api/',
      'Disallow: /v1/',
      '',
      'User-agent: MJ12bot',
      'User-agent: DotBot',
      'User-agent: Epochal-Search',
      'Disallow: /',
      '',
      'Sitemap: https://nadeshiko.co/sitemap_index.xml',
      '# END nuxt-robots',
    ].join('\n');

    const output = applyCrawlDelay(input, 5);

    expect(output).toContain(
      [
        'User-agent: Bingbot',
        'User-agent: YandexBot',
        'User-agent: Baiduspider',
        'Crawl-delay: 5',
        'Disallow: /api/',
        'Disallow: /v1/',
      ].join('\n'),
    );
    expect(output).not.toContain('User-agent: *\nCrawl-delay');
    expect(output).not.toContain('Epochal-Search\nCrawl-delay');
  });

  it('leaves staging Disallow-all robots.txt untouched', () => {
    const staging = 'User-agent: *\nDisallow: /';
    expect(applyCrawlDelay(staging, 5)).toBe(staging);
  });

  it('is idempotent when Crawl-delay is already present', () => {
    const input = 'User-agent: Bingbot\nCrawl-delay: 5\nDisallow: /api/';
    expect(applyCrawlDelay(input, 5)).toBe(input);
  });
});
