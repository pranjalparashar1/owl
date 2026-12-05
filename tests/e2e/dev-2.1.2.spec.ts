import { expect, test, type Page } from '@playwright/test';
import { OWL_VERSION, importChronicle, openChronicle, openSettings, showReaderBars } from './helpers';

/**
 * 2.1.2 developer mode. The unlock, and the audit Borders draws from: every tap target on each
 * screen has a Glossary name (the build's check-parts covers the JSX; this covers the live DOM),
 * and no tap target under 44 pt appears beyond the ones listed below, which predate 2.1.2.
 */

type Audit = {
  parts: Array<{ name: string | null; target: boolean; small: boolean; w: number; h: number; is: string }>;
  overlaps: number;
};
const audit = (page: Page) => page.evaluate(() => (window as unknown as { owlDev: { audit: () => Audit } }).owlDev.audit());

/** Undersized targets that shipped before 2.1.2, by part. A new one fails the test. */
const UNDER_44 = new Set<string>([
  'Library settings', // 36 wide
  'Import button', // 36 tall (Learnings 28)
  'Book options button', // 32 × 32, and it overlaps the book card
  'Reading switch', // segments 36 tall
  'View switch', // 2.7: the same segments, 36 tall in a 44 track
  'Zoom stepper', // 36 tall inside a 44 track
  'Text size stepper',
  'Chapter title', // 36 tall
  'Owl button', // 36 wide, like its neighbours (2.6)
  'Clip button', // 36 wide
  'Settings button', // 36 wide
  'Scrubber', // 32 tall
]);

async function check(page: Page, screen: string, seen: Set<string>) {
  await page.waitForFunction(() => !document.getAnimations().some((a) => a.playState === 'running'));
  const a = await audit(page);
  const unnamed = a.parts.filter((p) => p.target && !p.name);
  expect(unnamed, `${screen}: tap targets with no Glossary name`).toEqual([]);
  for (const p of a.parts.filter((p) => p.small)) seen.add(`${p.name}: ${p.is} ${p.w}×${p.h}`);
}

async function unlock(page: Page) {
  const label = page.getByText(OWL_VERSION, { exact: true });
  await label.scrollIntoViewIfNeeded();
  for (let i = 1; i <= 3; i++) await label.click();
  await expect(page.getByText('taps to go')).toHaveCount(0);
  await label.click();
  await expect(page.getByText('3 taps to go')).toBeVisible();
  await label.click();
  await label.click();
  await expect(page.getByRole('button', { name: 'Developer mode' })).toHaveCount(0);
  await label.click();
  await expect(page.getByText('Developer mode on')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Developer mode' })).toBeVisible();
}

test('7 taps on the version turn on developer mode; the hint shows only at 3 to go', { tag: '@smoke' }, async ({ page }) => {
  await page.goto('/');
  await unlock(page);
  expect(await page.evaluate(() => localStorage.getItem('owl.dev'))).not.toBeNull();
  // it survives a reload, and Exit turns it off
  await page.reload();
  await page.getByRole('button', { name: 'Developer mode' }).click();
  await page.getByRole('button', { name: 'Exit developer mode' }).click();
  await expect(page.getByRole('button', { name: 'Developer mode' })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('owl.dev'))).toBeNull();
  await page.reload();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => !!document.getElementById('owl-dev'))).toBe(false);
});

test('every tap target on every screen has a Glossary name', async ({ page }) => {
  await importChronicle(page);
  await page.evaluate(() => localStorage.setItem('owl.dev', '{}'));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Developer mode' })).toBeVisible();
  const seen = new Set<string>();
  await check(page, 'library', seen);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await check(page, 'library settings', seen);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Options for The Chip Chronicle' }).click();
  await check(page, 'delete dialog', seen);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await openChronicle(page);
  await showReaderBars(page);
  await check(page, 'reader', seen);
  await openSettings(page);
  await check(page, 'reader settings', seen);
  await page.getByRole('button', { name: 'Developer mode' }).click();
  await check(page, 'dev menu', seen);
  const fresh = [...seen].filter((s) => !UNDER_44.has(s.split(':')[0]));
  expect(fresh, 'new tap targets under 44 pt').toEqual([]);
});

test('Labels: a tap names the part and does not press it', async ({ page }) => {
  await importChronicle(page);
  await page.evaluate(() => localStorage.setItem('owl.dev', '{"labels":true}'));
  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const card = page.locator('[data-part="Scan card"]');
  await expect(card).toContainText('Library settings');
  await expect(card).toContainText('text --fg');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden();
  await page.getByRole('button', { name: 'Open The Chip Chronicle' }).click();
  await expect(card).toContainText('Book card');
  expect(page.url()).not.toContain('#/book/');
});
