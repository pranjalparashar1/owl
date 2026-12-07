import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { currentPage, goToPage, mockWikipedia, showReaderBars } from './helpers';

/**
 * 2.7.6.3 Perch "So far" (pranjal: readers of dense prose forget how a chapter began): the chapter's
 * moments before this page, in order, each with its page; a tap goes back there. recap.pdf is made
 * by fixtures/make-recap.py: chapter one is pages 1-6, page 6 opens "Nobody expected the flood".
 */
const RECAP = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'recap.pdf');

async function openBook(page: Page) {
  await mockWikipedia(page);
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(RECAP);
  await page.getByRole('button', { name: 'Open The Callow Canal' }).click();
  await expect(page.locator('.textLayer span').first()).toBeAttached();
}

async function openPerch(page: Page) {
  await showReaderBars(page);
  await page.getByRole('button', { name: 'Who and what is on this page' }).click();
  const drawer = page.getByRole('dialog', { name: 'Lookup' });
  await expect(drawer.getByText('In this chapter')).toBeVisible();
  await expect(drawer.locator('[aria-busy="true"]')).toHaveCount(0);
  return drawer;
}

test('So far tells the chapter up to this page, in order, and goes back to a moment', async ({ page }) => {
  await openBook(page);
  await goToPage(page, 6);
  const drawer = await openPerch(page);
  const soFar = drawer.getByRole('region', { name: 'So far' });
  await expect(soFar).toBeVisible();
  // 2.7.6.31 (pranjal): two moments show, the rest fold into a dropdown
  const beats = soFar.locator('button[data-part="So far"]');
  const more = soFar.getByRole('button', { name: /more moments$/ });
  const rest = soFar.locator('.so-far-rest');
  await expect(soFar.locator('.so-far > li:not(.so-far-rest)')).toHaveCount(2);
  expect((await rest.boundingBox())!.height).toBe(0);
  const n = await beats.count();
  expect(n).toBeGreaterThanOrEqual(3);
  expect(n).toBeLessThanOrEqual(5);
  await expect(more).toHaveText(`+${n - 2}`);
  await more.click();
  await expect(soFar.getByRole('button', { name: 'Fewer moments' })).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(async () => (await rest.boundingBox())!.height).toBeGreaterThan(100);
  await expect.poll(() => beats.last().evaluate((e) => getComputedStyle(e.closest('li')!).opacity)).toBe('1');
  // in page order, from the chapter's start, nothing from this page or after
  const pages = (await soFar.locator('.tabular-nums').allTextContents()).map(Number);
  expect(pages).toEqual([...pages].sort((a, b) => a - b));
  expect(pages[0]).toBeLessThanOrEqual(2);
  expect(Math.max(...pages)).toBeLessThan(6);
  await expect(soFar).not.toContainText('flood');
  await expect(soFar).not.toContainText('strike');
  // whole sentences from the book, the names that matter in them
  await expect(soFar).toContainText('Merrow');
  for (const t of await soFar.locator('.so-far-text').allTextContents()) expect(t).toMatch(/^[A-Z].*[.…]$/);
  // So far sits above the names
  const box = await soFar.boundingBox();
  const people = await drawer.getByRole('region', { name: 'People' }).boundingBox();
  expect(box!.y).toBeLessThan(people!.y);

  // a moment goes back to its page; the back chip returns
  await beats.first().click();
  await expect(drawer).toBeHidden();
  await expect.poll(() => currentPage(page)).toBe(pages[0]);
  await expect(page.getByRole('button', { name: 'Back to page 6' })).toBeVisible();
});

test('the first page of a chapter has no So far', async ({ page }) => {
  await openBook(page);
  await goToPage(page, 7);
  const drawer = await openPerch(page);
  await expect(drawer).toContainText('The Strike');
  await expect(drawer.getByRole('region', { name: 'So far' })).toHaveCount(0);
});
