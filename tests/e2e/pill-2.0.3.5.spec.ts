import { expect, test } from '@playwright/test';
import { closeSettings, importChronicle, openChronicle, openSettings, selectWord } from './helpers';

/** WCAG contrast ratio of two rgb() colours. */
const contrast = (a: number[], b: number[]) => {
  const lum = (c: number[]) => {
    const [r, g, bl] = c.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const rgb = (c: string) =>
  c
    .match(/\d+(\.\d+)?/g)!
    .slice(0, 3)
    .map(Number);

for (const theme of ['Light', 'Sepia', 'Dark', 'Black']) {
  test(`${theme}: the Look up pill is Owl's violet, stands out from the page, with a soft shadow (2.0.3.5)`, async ({ page }) => {
    await importChronicle(page);
    await openChronicle(page);
    const panel = await openSettings(page);
    await panel.getByRole('radio', { name: theme }).click();
    await closeSettings(page);
    await selectWord(page, 'founded', 1);
    const pill = page.getByRole('button', { name: /^Look up/ });
    await expect(pill).toBeVisible();
    const s = await pill.evaluate((el) => {
      const swatch = document.createElement('div');
      swatch.style.background = 'var(--reader-bg)';
      document.body.append(swatch);
      const pageBg = getComputedStyle(swatch).backgroundColor;
      swatch.remove();
      const cs = getComputedStyle(el);
      return { bg: cs.backgroundColor, fg: getComputedStyle(el.querySelector('span')!).color, shadow: cs.boxShadow, pageBg };
    });
    // the same pill in every theme
    expect(s.bg).toBe('rgb(128, 81, 242)');
    // the words read on it (AA), and the pill reads against the page (AA for controls, 3:1)
    expect(contrast(rgb(s.fg), rgb(s.bg))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(rgb(s.bg), rgb(s.pageBg))).toBeGreaterThanOrEqual(3.5);
    // 2.0.3.4's shadow was 45% black spread 28 px (a dark halo on light pages): now faint and tight
    const [alpha, blur] = [
      Number(/rgba\(0, 0, 0, ([\d.]+)\)/.exec(s.shadow)?.[1] ?? 1),
      Number(/(\d+)px -/.exec(s.shadow)?.[1] ?? 99),
    ];
    expect(alpha).toBeLessThanOrEqual(0.2);
    expect(blur).toBeLessThanOrEqual(12);
  });
}
