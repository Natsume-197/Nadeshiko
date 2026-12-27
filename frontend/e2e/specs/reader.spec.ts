import type { Page } from '@playwright/test';
import { epub } from '../epub';
import { test, expect } from '../fixtures';

/**
 * The book reader is an app that comes built from its own repository. Only a browser can say that it loads under our
 * policy, lives with our styles and address, and hands its words over to our card.
 */
const TITLE = '傘の話';
const header = (page: Page) => page.locator('header.nd-site-header');
const text = (page: Page) => page.locator('[data-reader-renderer]');

async function openBook(page: Page) {
  await page.goto('/en/reader');
  await page
    .locator('[data-nanahoshi] input[type="file"]')
    .first()
    .setInputFiles(epub(TITLE, ['雨が降っていたので、傘を持って出かけた。']));
  await expect(text(page)).toContainText('傘を持って');
}

/** The middle of a letter of the open book. */
const letter = (page: Page, one: string) =>
  text(page).evaluate((book, one) => {
    const words = document.createTreeWalker(book, NodeFilter.SHOW_TEXT);
    while (words.nextNode()) {
      const at = (words.currentNode as Text).data.indexOf(one);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(words.currentNode, at);
      range.setEnd(words.currentNode, at + 1);
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    }
    throw new Error(`There is no ${one} in the book`);
  }, one);

test.describe('the book reader', () => {
  test('is an app of its own inside the site', async ({ page }) => {
    const wrong: string[] = [];
    page.on('pageerror', (error) => wrong.push(String(error)));
    // What our policy stops, of which the console does not say everything.
    page.on('console', (message) => {
      if (/^stopped: |permissions policy/i.test(message.text())) wrong.push(message.text());
    });
    await page.addInitScript(() =>
      document.addEventListener('securitypolicyviolation', ({ effectiveDirective, blockedURI }) =>
        console.warn(`stopped: ${effectiveDirective} ${blockedURI}`),
      ),
    );

    await openBook(page);
    await expect(header(page)).toBeHidden();
    await expect(page).toHaveTitle(new RegExp(TITLE));

    // A reload stays in the book, and Back goes to the shelf, with the site around it.
    await page.reload();
    await expect(text(page)).toBeVisible();
    await expect(header(page)).toBeHidden();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
    await expect(header(page)).toBeVisible();
    await expect(page).not.toHaveURL(/book=/);
    expect(wrong).toEqual([]);
  });

  test('has a section of ours in its settings', async ({ page }) => {
    await openBook(page);
    await page.getByRole('button', { name: 'Show reader menu' }).click();
    await page.getByRole('button', { name: 'Open Quick Settings' }).click();
    const section = page.getByRole('dialog').getByRole('button', { name: 'Nadeshiko' });
    await expect
      .poll(() => section.locator('img').evaluate((logo: HTMLImageElement) => logo.naturalWidth))
      .toBeGreaterThan(0);
    await section.click();
    await expect(page.getByRole('group', { name: 'Look words up by touching them' })).toBeVisible();
  });

  test('a tapped word opens the word card of the site beside it', async ({ page }) => {
    await openBook(page);
    const { x, y } = await letter(page, '傘');
    await page.mouse.click(x, y);
    const card = page.locator('.token-tooltip');
    await expect(card).toContainText('傘', { timeout: 15_000 });
    const box = (await card.boundingBox())!;
    expect(box.y > y || box.y + box.height < y).toBe(true);
    // One tap or one key only closes it.
    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
    await expect(text(page)).toBeVisible();
  });
});
