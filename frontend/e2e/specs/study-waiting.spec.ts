import { test, expect, loginAsE2EUser } from '../auth';

/** What waits today comes in the page from the server, so that nothing moves once it is there. */
test('the home page has today’s reviews from the server, and the browser does not ask for them', async ({ page }) => {
  await loginAsE2EUser(page);
  const { waiting } = await (await page.request.get('/v1/user/study/waiting')).json();
  const html = await (await page.request.get('/en')).text();
  const any = waiting !== null && waiting.due + waiting.fresh > 0;
  expect(html.includes('data-testid="home-study"')).toBe(any);

  let asked = 0;
  page.on('request', (request) => {
    if (request.url().includes('/study/waiting')) asked += 1;
  });
  await page.goto('/en');
  await expect(page.getByTestId('home-study')).toHaveCount(any ? 1 : 0);
  expect(asked).toBe(0);
});

test('who has not signed in has none', async ({ request }) => {
  const html = await (await request.get('/en')).text();
  expect(html).not.toContain('data-testid="home-study"');
});
