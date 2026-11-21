import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

const WCAG_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Sin fallos AA de axe. El mensaje lista cada regla con sus elementos. */
export async function expectNoAxeViolations(page: Page, where: string) {
  // Sin transiciones en curso: a mitad de una, axe mide un color intermedio que nadie ve fijo.
  await page.waitForFunction(() => document.getAnimations().length === 0);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  const summary = violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
  expect(summary, `axe en ${where}`).toEqual([]);
}
