import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './support/axe';
import { addCategory } from './support/db';
import { setUpAdmin } from './support/flows';

// Configuración del ADMIN y caja del día contra la API real: márgenes, interruptor, impuestos y
// tipo de cambio desde la web; después una venta del día aparece en la caja. axe en las dos
// pantallas. Esperar un TOTP nuevo puede tomar hasta 30 s.
test.setTimeout(300_000);

const s = randomBytes(3).toString('hex');
const CATEGORY = `Frenos E2E ${s}`;
const PRODUCT = `Zapata de freno ${s}`;

async function goTo(page: Page, name: string) {
  await page.getByRole('navigation', { name: 'Mostrador' }).getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page.getByRole('main')).not.toHaveAttribute('aria-busy', 'true');
}

test('ADMIN: configura márgenes, interruptor, impuestos y tipo de cambio, y ve la caja del día', async ({
  page,
}) => {
  addCategory(CATEGORY);
  await setUpAdmin(page);
  await page
    .getByRole('navigation', { name: 'Mostrador' })
    .getByRole('link', { name: 'Configuración' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Configuración' })).toBeVisible();
  // Cada formulario carga su valor al montar y, si la carga llega tarde, pisa lo que ya se
  // escribió (la pantalla no marca cuándo terminó de cargar). Se espera a que la red quede quieta.
  await page.waitForLoadState('networkidle');

  await test.step('márgenes e interruptor', async () => {
    const global = page.getByRole('form', { name: 'Margen mínimo global' });
    await global.getByLabel('Margen mínimo global (%)').fill('25');
    await global.getByRole('button', { name: 'Guardar margen global' }).click();
    await expect(global.getByText('Guardado: 25 %.')).toBeVisible();

    const byCategory = page.getByRole('form', { name: 'Margen mínimo por categoría' });
    await byCategory.getByLabel(`Margen de ${CATEGORY} (%)`).fill('30');
    await byCategory.getByRole('button', { name: 'Guardar márgenes por categoría' }).click();
    await expect(byCategory.getByText('Guardado 1 cambio.')).toBeVisible();

    const alert = page.getByRole('form', { name: 'Venta bajo el margen' });
    await alert.getByLabel('Vender bajo el margen mínimo pide autorización').check();
    await alert.getByRole('button', { name: 'Guardar interruptor' }).click();
    await expect(alert.getByText('Encendido: hace falta autorizar.')).toBeVisible();
  });

  await test.step('impuestos y tipo de cambio, con motivo', async () => {
    const taxes = page.getByRole('form', { name: 'Impuestos' });
    await taxes.getByLabel('IVA (%)').fill('13');
    await taxes.getByLabel('IT (%)').fill('3');
    await taxes.getByLabel('Motivo del cambio de impuestos').fill('Alta de la configuración');
    await taxes.getByRole('button', { name: 'Guardar impuestos' }).click();
    await expect(taxes.getByText('Guardado: IVA 13 %, IT 3 %.')).toBeVisible();

    const exchange = page.getByRole('form', { name: 'Tipo de cambio de referencia' });
    await exchange.getByLabel('Bolivianos por 1 USD').fill('6.96');
    await exchange.getByLabel('Motivo del tipo de cambio').fill('Oficial');
    await exchange.getByRole('button', { name: 'Guardar tipo de cambio' }).click();
    await expect(exchange.getByText('Vigente: Bs 6,9600 por dólar.')).toBeVisible();
    await expectNoAxeViolations(page, 'la configuración');
  });

  await test.step('una venta del día aparece en la caja', async () => {
    await goTo(page, 'Productos');
    await page.getByLabel('Sucursal activa').selectOption('SC1');
    await expect(page.getByLabel('Sucursal activa')).toHaveValue('SC1');
    await page.getByLabel('Nombre', { exact: true }).fill(PRODUCT);
    await page.getByLabel('Categoría').selectOption({ label: CATEGORY });
    await page.getByLabel('Ubicación en Sucursal 1').fill('Z-9');
    await page.getByRole('button', { name: 'Crear producto' }).click();
    await expect(page.getByText(/^Producto creado: /)).toBeVisible();
    const price = page.getByRole('form', { name: 'Precio de venta' });
    await price.getByLabel('Precio nuevo (Bs)').fill('100');
    await price.getByRole('button', { name: 'Aprobar precio' }).click();
    await expect(price.getByText('Precio vigente: Bs 100,00.')).toBeVisible();

    await goTo(page, 'Compra');
    const buy = page.getByRole('combobox', { name: 'Agregar repuesto a la compra' });
    await buy.fill(PRODUCT);
    await buy.press('Enter');
    await expect(page.getByRole('listbox', { name: 'Agregar repuesto a la compra' })).toBeVisible();
    await buy.press('Enter');
    await page.getByLabel(`Cantidad de ${PRODUCT}`).fill('2');
    await page.getByLabel(`Costo unitario de ${PRODUCT} (Bs)`).fill('40');
    await page.getByRole('button', { name: 'Registrar compra' }).click();
    await expect(page.getByText('Compra registrada.')).toBeVisible();

    await goTo(page, 'Venta rápida');
    await page.keyboard.type(PRODUCT.toLowerCase());
    await page.keyboard.press('Enter');
    await expect(page.getByRole('listbox', { name: 'Agregar repuesto' })).toBeVisible();
    await page.keyboard.press('Enter');
    await page.keyboard.press('F9');
    const done = page.getByText(/^Venta N\.º \d+ registrada\./);
    await expect(done).toBeVisible();
    const number = /N\.º (\d+)/.exec((await done.textContent()) ?? '')![1]!;

    await goTo(page, 'Caja del día');
    const sales = page.getByRole('table', { name: 'Ventas del día' });
    await expect(
      sales.getByRole('row').filter({ hasText: new RegExp(`^${number}\\d{2}:\\d{2}`) }),
    ).toContainText('Efectivo · Bs 100,00');
    await expect(page.getByText(/^Efectivo esperado en caja: Bs /)).toBeVisible();
    await expect(page.getByText(/^Costo de lo vendido: Bs /)).toBeVisible();
    await expectNoAxeViolations(page, 'la caja del día');
  });
});
