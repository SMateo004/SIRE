import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

// Capturas de pantalla del ensayo, solo si DEMO_CAPTURAS nombra una carpeta. No cambian el ensayo:
// una captura no mueve el foco ni el estado de la página.
//
//   DEMO_CAPTURAS=<carpeta>   guarda <nombre>.png a 1366x768 (y a 1920x1080 las que lo piden).
//   DEMO_VARIANTES=<carpeta>  además, en las capturas marcadas, una por cada <variante>.css de la
//                             carpeta, inyectada encima de la hoja real (propuestas visuales).

const DIR = process.env['DEMO_CAPTURAS'];
const VARIANTS_DIR = process.env['DEMO_VARIANTES'];

export const CAPTURE_VIEWPORT = { width: 1366, height: 768 };
// 125 % de zoom del navegador en una pantalla de 1366x768: la página ve 1093x614 píxeles CSS.
export const ZOOM_125_VIEWPORT = { width: 1093, height: 614 };
const WIDE_VIEWPORT = { width: 1920, height: 1080 };

export const capturing = DIR !== undefined && DIR !== '';

const variants = VARIANTS_DIR
  ? readdirSync(VARIANTS_DIR)
      .filter((file) => file.endsWith('.css'))
      .sort()
      .map((file) => ({
        name: basename(file, '.css'),
        css: readFileSync(join(VARIANTS_DIR, file), 'utf8'),
      }))
  : [];

/** Hallazgos de las comprobaciones de pantalla (axe, desborde, título): el ensayo falla si hay alguno. */
export const screenFindings: string[] = [];

const WCAG_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** axe AA, sin desborde horizontal y un solo título de nivel 1, a un tamaño de ventana. */
async function inspect(page: Page, label: string) {
  await page.waitForFunction(() => document.getAnimations().length === 0);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  for (const v of violations) {
    screenFindings.push(
      `${label}: axe ${v.id} en ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
    );
  }
  const layout = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    titles: document.querySelectorAll('h1').length,
  }));
  if (layout.overflow > 0)
    screenFindings.push(`${label}: desborde horizontal de ${layout.overflow} px`);
  if (layout.titles !== 1) screenFindings.push(`${label}: ${layout.titles} títulos de nivel 1`);
}

interface CaptureOptions {
  /** También al 125 % de zoom, con axe, desborde y título en los dos tamaños. */
  screen?: boolean;
  /** También a 1920x1080. */
  wide?: boolean;
  /** También con cada variante de DEMO_VARIANTES. */
  variants?: boolean;
}

async function shot(page: Page, file: string) {
  // Sin animaciones ni cursor parpadeante: la misma pantalla da la misma imagen.
  await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' });
}

export async function capture(page: Page, name: string, options: CaptureOptions = {}) {
  if (!capturing || !DIR) return;
  mkdirSync(DIR, { recursive: true });
  const sizes = options.wide ? [CAPTURE_VIEWPORT, WIDE_VIEWPORT] : [CAPTURE_VIEWPORT];
  if (options.screen) {
    await page.setViewportSize(CAPTURE_VIEWPORT);
    await inspect(page, `${name} a 1366x768`);
    await page.setViewportSize(ZOOM_125_VIEWPORT);
    await inspect(page, `${name} al 125 %`);
    await shot(page, join(DIR, `${name}-zoom125.png`));
  }
  for (const size of sizes) {
    await page.setViewportSize(size);
    const suffix = size === CAPTURE_VIEWPORT ? '' : `-${size.width}`;
    await shot(page, join(DIR, `${name}${suffix}.png`));
    if (!options.variants) continue;
    for (const variant of variants) {
      const style = await page.addStyleTag({ content: variant.css });
      await shot(page, join(DIR, `${name}${suffix}--${variant.name}.png`));
      await style.evaluate((node) => node.parentNode?.removeChild(node));
    }
  }
  await page.setViewportSize(CAPTURE_VIEWPORT);
}
