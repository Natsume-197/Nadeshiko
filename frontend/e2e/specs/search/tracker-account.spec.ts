import type { Page } from '@playwright/test';

import { test, expect } from '../../auth';
import { SearchPage } from '../../pages/SearchPage';

/**
 * A search by a reader with an anime tracker connected.
 *
 * The tracker decides which titles a search leaves out. It used to be asked for after the results were on screen, so
 * the list was fetched twice: whole first, hidden titles included, and then again without them.
 *
 * Only the tracker's own answer is faked: connecting one takes an AniList or MAL account. That is also why the search
 * starts from the home page: opened from a link, the server reads the tracker itself, out of reach of this mock.
 */

const QUERY = '彼女';

const shownIds = (page: Page) => page.getByTestId('segment-card').evaluateAll((cards) => cards.map((card) => card.id));

test.describe('Search with an anime tracker connected', () => {
  test('asks for the results once, already without the titles the tracker hides', async ({ page }) => {
    const search = new SearchPage(page);
    await search.goto(QUERY);
    await search.expectResultsVisible();
    const hiddenSentence = (await shownIds(page))[0]!;
    const segment = await page.request.get(`/v1/media/segments/${hiddenSentence}`);
    expect(segment.ok()).toBe(true);
    const { mediaPublicId } = (await segment.json()) as { mediaPublicId: string };

    await page.route('**/v1/user/connections/tracker', (route) =>
      route.fulfill({
        json: {
          configuredProviders: ['anilist'],
          connection: { provider: 'anilist', effectiveSettings: { spoilerGuardEnabled: true, hidePlanToWatch: true } },
          canUsePatronPerks: false,
          coverage: null,
          customLists: [],
          customListCount: 0,
          missingAnime: [],
          entries: [{ mediaPublicId, status: 'PLANNING', progress: 0, title: 'Planned', customLists: [] }],
        },
      }),
    );
    // A new document: the first search left this account's own answer, no tracker, in the page's state.
    await page.goto('/');
    const searches: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/v1/search') searches.push(request.postData() ?? '');
    });
    const trackerRead = page.waitForResponse('**/v1/user/connections/tracker');

    await search.search(QUERY);
    await search.expectResultsVisible();
    await trackerRead;
    // Time for a second request to leave, if anything still asked for one.
    await page.waitForRequest('**/v1/search', { timeout: 2_000 }).catch(() => null);

    expect(searches).toHaveLength(1);
    expect(searches[0]).toContain(mediaPublicId);
    expect(await shownIds(page)).not.toContain(hiddenSentence);
  });
});
