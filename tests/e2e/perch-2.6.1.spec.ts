import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { goToPage, mockWikipedia, showReaderBars } from './helpers';

/**
 * 2.6.1 Perch (pranjal): the chapter so far, in sections, a lone surname read as the full name the
 * book means ("Musk" -> Elon Musk, from the title), and an article on something else gives way to
 * choices ranked by the chapter. musk.pdf is made by fixtures/make-musk.py.
 */
const MUSK = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'musk.pdf');

const json = (body: unknown) => ({
  status: 200,
  contentType: 'application/json',
  headers: { 'access-control-allow-origin': '*' },
  body: JSON.stringify(body),
});

async function openMusk(page: Page) {
  const mock = await mockWikipedia(page);
  // registered last, so asked first; anything else falls back to the shared mock
  await page.route(/wikipedia\.org/, async (route) => {
    const url = decodeURIComponent(route.request().url());
    if (/summary\/Elon_Musk$/.test(url))
      return route.fulfill(
        json({
          type: 'standard',
          title: 'Elon Musk',
          description: 'Businessman (born 1971)',
          extract: 'Elon Musk is a businessman.',
        }),
      );
    if (/summary\/Musk$/.test(url))
      return route.fulfill(
        json({
          type: 'standard',
          title: 'Musk',
          description: 'Class of aromatic substances',
          extract: 'Musk is a class of aromatic substances used as base notes in perfumery.',
        }),
      );
    if (/summary\/Kimbal$/.test(url))
      return route.fulfill(
        json({ type: 'standard', title: 'Kimbal', description: 'Cheese', extract: 'Kimbal is a mild cheese.' }),
      );
    if (url.includes('list=search') && /srsearch=Kimbal&/.test(url)) {
      mock.requests.push(url);
      return route.fulfill(
        json({
          query: {
            search: [
              { title: 'Kimbal', snippet: 'a mild cheese' },
              { title: 'Kimbal Musk', snippet: 'Restaurateur, co-founder of Zip2 with his brother Elon Musk' },
            ],
          },
        }),
      );
    }
    return route.fallback();
  });
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(MUSK);
  await page.getByRole('button', { name: 'Open Elon Musk' }).click();
  await expect(page.locator('.textLayer span').first()).toBeAttached();
  return mock;
}

async function openPerch(page: Page) {
  await showReaderBars(page);
  await page.getByRole('button', { name: 'Who and what is on this page' }).click();
  const drawer = page.getByRole('dialog', { name: 'Lookup' });
  await expect(drawer.locator('section[data-kind]').first()).toBeVisible();
  return drawer;
}

test('Perch reads the chapter so far, in sections, and a lone "Musk" is Elon Musk', async ({ page }) => {
  await openMusk(page);
  await goToPage(page, 6);
  const drawer = await openPerch(page);
  await expect(drawer).toContainText('In this chapter');
  await expect(drawer).toContainText('Zip2');
  const people = drawer.getByRole('region', { name: 'People' });
  await expect(people.getByRole('button', { name: /^Elon Musk, / })).toBeVisible();
  await expect(drawer.getByRole('button', { name: /^Musk, / })).toHaveCount(0);
  await expect(drawer.getByRole('region', { name: 'Places' }).getByRole('button', { name: /^Palo Alto, / })).toBeVisible();
  await expect(drawer.getByRole('region', { name: 'Events' }).getByRole('button', { name: /^World War II, / })).toBeVisible();
  // earlier pages of this chapter count; the last chapter and pages ahead don't
  await expect(drawer.getByRole('button', { name: /^Compaq, / })).toBeVisible();
  await expect(drawer.getByRole('button', { name: /^Pretoria, / })).toHaveCount(0);
  await expect(drawer.getByRole('button', { name: /^SpaceX, / })).toHaveCount(0);

  await people.getByRole('button', { name: /^Elon Musk, / }).click();
  await expect(drawer).toContainText('Elon Musk is a businessman.');
  // In this book counts the pages that say only "Musk" too (1-3 Elon Musk; 2, 4, 6, 8 Musk)
  await expect(drawer.getByRole('button', { name: /^p\. 1 · 6 pages$/ })).toBeVisible({ timeout: 30_000 });
});

test('a name whose article is about something else shows choices ranked by the chapter', async ({ page }) => {
  await openMusk(page);
  await goToPage(page, 5);
  const drawer = await openPerch(page);
  await drawer
    .getByRole('region', { name: 'People' })
    .getByRole('button', { name: /^Kimbal, / })
    .click();
  const choices = drawer.getByRole('listitem');
  await expect(choices.first()).toContainText('Kimbal Musk');
  await expect(drawer).not.toContainText('Kimbal is a mild cheese.');
  // a plain lookup of the word still finds the article (the choices aren't cached for it)
  await drawer.getByRole('button', { name: 'Back to results' }).click();
  await drawer.getByRole('searchbox', { name: 'Search Wikipedia' }).fill('Kimbal');
  await drawer.getByRole('searchbox', { name: 'Search Wikipedia' }).press('Enter');
  await expect(drawer).toContainText('Kimbal is a mild cheese.');
});
