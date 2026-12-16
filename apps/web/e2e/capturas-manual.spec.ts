import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { addCatalogProduct, addStock, setMarginRules } from './support/db';
import { setUpAdmin } from './support/flows';

// Capturas para los manuales (OLEADA 6). No es una prueba: solo corre con CAPTURAS=1 y deja las
// imágenes en docs/manuales/img (ruta relativa a apps/web, donde corre Playwright).
test.skip(!process.env['CAPTURAS'], 'Solo con CAPTURAS=1');
test.setTimeout(300_000);
test.use({ viewport: { width: 1280, height: 800 } });

const OUT = '../../docs/manuales/img';
const s = randomBytes(3).toString('hex');

async function shot(page: Page, name: string) {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('main')).not.toHaveAttribute('aria-busy', 'true');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${name}.png` });
}

test('capturas de los manuales', async ({ page }) => {
  mkdirSync(OUT, { recursive: true });
  const ok = `Pastilla de freno Kalmar ${s}`;
  const low = `Disco de freno Kalmar ${s}`;
  addCatalogProduct(ok, 'SC1', 'A-1', '80');
  addStock(ok, 'SC1', 20, '30');
  addCatalogProduct(low, 'SC1', 'A-2', '31');
  addStock(low, 'SC1', 20, '30');
  setMarginRules('0.2', false);

  await page.goto('/entrar');
  await page.screenshot({ path: `${OUT}/01-login.png` });
  await setUpAdmin(page);
  await page.getByLabel('Sucursal activa').selectOption('SC1');

  await page.goto('/buscar');
  await page.getByRole('search').locator('input').first().fill('pastilla kalmar');
  await page.keyboard.press('Enter');
  await expect(page.getByText(ok).first()).toBeVisible();
  await shot(page, '02-buscar');

  await page.goto('/venta');
  const box = page.getByRole('combobox', { name: 'Agregar repuesto' });
  await box.fill(ok.toLowerCase());
  await box.press('Enter');
  await expect(page.getByRole('listbox', { name: 'Agregar repuesto' })).toBeVisible();
  await box.press('Enter');
  await expect(page.getByRole('table', { name: 'Líneas de la venta' })).toContainText(ok);
  await shot(page, '03-venta');
  await page.keyboard.press('F9');
  await expect(page.getByText(/^Venta N\.º \d+ registrada/)).toBeVisible();
  await shot(page, '04-venta-cobrada');

  await box.fill(low.toLowerCase());
  await box.press('Enter');
  await expect(page.getByRole('listbox', { name: 'Agregar repuesto' })).toBeVisible();
  await box.press('Enter');
  await page
    .getByRole('button', { name: 'Guardar como cotización' })
    .click({ timeout: 8000 })
    .catch(() => {});
  await page.waitForTimeout(1500);
  await page.goto('/cotizacion');
  await shot(page, '05-cotizacion');

  await page.goto('/ventas');
  await shot(page, '06-devolucion');
  await page.goto('/productos');
  await shot(page, '10-alta-producto');
  await page.goto('/compra');
  await shot(page, '11-compra');
  await page.goto('/importacion');
  await shot(page, '12-importacion');
  await page.goto('/transferencias');
  await shot(page, '13-transferencias');
  await page.goto('/caja');
  await shot(page, '14-caja');
  await page.goto('/usuarios');
  await shot(page, '15-usuarios');
  await page.goto('/auditoria');
  await shot(page, '16-auditoria');
});
