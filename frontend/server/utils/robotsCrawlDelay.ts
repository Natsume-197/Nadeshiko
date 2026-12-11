export const CRAWL_DELAY_CRAWLERS = ['Bingbot', 'YandexBot', 'Baiduspider'] as const;
export const CRAWL_DELAY_SECONDS = 5;

const CRAWL_DELAY_SET = new Set(CRAWL_DELAY_CRAWLERS.map((ua) => ua.toLowerCase()));

/**
 * `@nuxtjs/robots` omits non-RFC9309 `Crawl-delay` from its typed group schema, so inject it into the
 * rendered block for crawlers that honour it (Bingbot, YandexBot, Baiduspider). Inserting immediately after
 * the last `User-agent:` line keeps it inside the group even if trailing comments are present.
 */
export function applyCrawlDelay(robotsTxt: string, seconds: number = CRAWL_DELAY_SECONDS): string {
  const blocks = robotsTxt.split(/\r?\n\r?\n/);

  const updated = blocks.map((block) => {
    const lines = block.split(/\r?\n/);
    let lastUserAgentIdx = -1;
    let matchesTarget = false;

    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i]?.trim() ?? '';
      if (/^Crawl-delay:/i.test(trimmed)) return block;

      const match = /^User-agent:\s*(.+)$/i.exec(trimmed);
      if (match) {
        lastUserAgentIdx = i;
        const ua = match[1]?.trim().toLowerCase();
        if (ua && CRAWL_DELAY_SET.has(ua)) {
          matchesTarget = true;
        }
      }
    }

    if (!matchesTarget || lastUserAgentIdx === -1) return block;

    lines.splice(lastUserAgentIdx + 1, 0, `Crawl-delay: ${seconds}`);
    return lines.join('\n');
  });

  return updated.join('\n\n');
}
