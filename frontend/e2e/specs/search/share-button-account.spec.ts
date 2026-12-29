import type { Page } from '@playwright/test';

import { test, expect } from '../../auth';
import { SearchPage } from '../../pages/SearchPage';

/**
 * A share link opened by a signed-in reader who has told Nadeshiko which words they know.
 *
 * Their profile reaches the browser after the page is drawn, and a search page reloads its list with it. The sentence
 * page has no word to search for, so the same reload used to replace the shared sentence with thirty others about a
 * second after it showed. Signed out there is no profile and nothing to see, which is why `share-button.spec.ts` and
 * `sentence.spec.ts` stayed green through it.
 */

/** Long enough for a reload set off by the profile to leave the browser: it goes out in the same tick. */
const RELOAD_WINDOW_MS = 3_000;

const pathOf = (url: string) => new URL(url).pathname;

/** Counts the `rank` most common words as known, or takes that back with `null`. */
async function setKnownWords(page: Page, rank: number | null) {
  const response = await page.request.patch('/v1/user/vocabulary/bootstrap', { data: { rank } });
  expect(response.ok(), `setting the vocabulary level returned HTTP ${response.status()}`).toBe(true);
}

test.describe('Share button, signed in', () => {
  // The account is shared with the worker's other specs, which expect no profile.
  test.afterEach(async ({ page }) => setKnownWords(page, null));

  test('the shared sentence stays once the vocabulary profile arrives', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setKnownWords(page, 2_000);

    const search = new SearchPage(page);
    await search.goto('彼女');
    await search.expectResultsVisible();

    const card = search.segmentCards.first();
    const sentenceId = await card.getAttribute('id');
    expect(sentenceId).toBeTruthy();
    await card.getByTestId('share-button').click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`/sentence/${sentenceId}`);
    const sharedUrl = await page.evaluate(() => navigator.clipboard.readText());

    // Its own tab, as the reader who got the link opens it. Nothing the search page still asks for counts against it.
    const shared = await context.newPage();
    const searches: string[] = [];
    shared.on('request', (request) => {
      const path = pathOf(request.url());
      if (path.startsWith('/v1/search')) searches.push(`${request.method()} ${path}`);
    });
    const profile = shared.waitForResponse((response) => pathOf(response.url()) === '/v1/user/vocabulary');
    await shared.goto(sharedUrl, { waitUntil: 'domcontentloaded' });
    expect((await profile).ok()).toBe(true);

    await shared
      .waitForRequest((request) => pathOf(request.url()).startsWith('/v1/search'), { timeout: RELOAD_WINDOW_MS })
      .catch(() => null);
    expect(searches, 'the sentence page ran a search of its own').toEqual([]);
    const cards = new SearchPage(shared).segmentCards;
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toHaveAttribute('id', sentenceId!);
  });
});
