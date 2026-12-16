import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './support/axe';
import { addCatalogProduct, addStock } from './support/db';
import { setUpAdmin } from './support/flows';

// Accesibilidad completa (OLEADA 5), con la API real:
//  1. axe (WCAG 2.2 AA) en TODAS las pantallas: la lista sale del router, así que una pantalla nueva
//     hace fallar la prueba hasta que se agrega.
//  2. Zoom al 125 % y 150 % (una ventana de 1366×768 con ese zoom mide 1093×614 y 911×512 px CSS):
//     ninguna pantalla se desborda a lo ancho y axe sigue limpio.
//  3. Una venta de 10 líneas con «Cobrar» a la vista, a esos tres tamaños.
//  4. Cierre de caja solo con el teclado.
test.setTimeout(420_000);

const s = randomBytes(3).toString('hex');
const SIZES = [
  { name: '100 %', width: 1366, height: 768 },
  { name: '125 %', width: 1093, height: 614 },
  { name: '150 %', width: 911, height: 512 },
];

/** Las rutas que declara el router (apps/web/src/app/router.tsx), sin las de entrada. */
function routerPaths(): string[] {
  const source = readFileSync('src/app/router.tsx', 'utf8');
  const block = /const SCREENS[^{]*\{([\s\S]*?)\n\};/.exec(source)![1]!;
  return [...block.matchAll(/'(\/[a-z0-9-]*)'\s*:/g)].map((m) => m[1]!);
}
const ENTRY = new Set(['/enrolar-2fa', '/verificar-2fa', '/cambiar-contrasena']);

async function openScreen(page: Page, path: string) {
  await page.goto(path);
  await expect(page).toHaveURL(new RegExp(`${path === '/' ? '/$' : path}(\\?.*)?$`));
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('main')).not.toHaveAttribute('aria-busy', 'true');
  // Las reglas del negocio llegan después del título: sus listas largas son las que pueden desbordar.
  if (path === '/configuracion') {
    await expect(page.getByRole('button', { name: 'Guardar regla' }).first()).toBeVisible();
  }
}

const horizontalOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function tabTo(page: Page, target: Locator) {
  for (let press = 0; press < 60; press++) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target, 'no se llega con Tab').toBeFocused();
}

test('axe, zoom y teclado en todas las pantallas', async ({ page }) => {
  const paths = routerPaths().filter((p) => !ENTRY.has(p) && p !== '/entrar');
  // La lista del router tiene que estar completa: 16 pantallas de trabajo hoy (con Inicio).
  expect(paths.length).toBeGreaterThanOrEqual(16);

  const PRODUCTS = Array.from({ length: 10 }, (_, i) => `Repuesto A11Y ${i + 1} ${s}`);
  for (const [i, name] of PRODUCTS.entries()) {
    addCatalogProduct(name, 'SC1', `Z-A${i}`, '50');
    addStock(name, 'SC1', 20, '20');
  }
  await setUpAdmin(page);
  await page.getByLabel('Sucursal activa').selectOption('SC1');
  await expect(page.getByLabel('Sucursal activa')).toHaveValue('SC1');

  await test.step('axe en las pantallas de trabajo, al 100 %', async () => {
    for (const path of paths) {
      await openScreen(page, path);
      await expectNoAxeViolations(page, `la pantalla ${path}`);
    }
    await page.goto('/cambiar-contrasena');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoAxeViolations(page, 'la pantalla /cambiar-contrasena');
    // Una ruta que no existe vuelve a Inicio, sin pantalla en blanco.
    await page.goto('/no-existe');
    await expect(page).toHaveURL(/\/$/);
    await expectNoAxeViolations(page, 'una ruta desconocida');
  });

  for (const size of SIZES.slice(1)) {
    await test.step(`zoom ${size.name}: sin desborde horizontal y axe limpio`, async () => {
      await page.setViewportSize({ width: size.width, height: size.height });
      for (const path of paths) {
        await openScreen(page, path);
        expect(
          await horizontalOverflow(page),
          `desborde horizontal en ${path} a ${size.name}`,
        ).toBeLessThanOrEqual(1);
        await expectNoAxeViolations(page, `la pantalla ${path} a ${size.name}`);
      }
    });
  }

  for (const size of SIZES) {
    await test.step(`venta de 10 líneas con «Cobrar» a la vista a ${size.name}`, async () => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await openScreen(page, '/venta');
      const box = page.getByRole('combobox', { name: 'Agregar repuesto' });
      for (const name of PRODUCTS) {
        await box.fill(name.toLowerCase());
        await box.press('Enter');
        await expect(page.getByRole('listbox', { name: 'Agregar repuesto' })).toBeVisible();
        await box.press('Enter');
        await expect(page.getByRole('table', { name: 'Líneas de la venta' })).toContainText(name);
      }
      const rows = page.getByRole('table', { name: 'Líneas de la venta' }).getByRole('row');
      // Encabezado + 10 líneas.
      await expect(rows).toHaveCount(11);
      const charge = page.getByRole('button', { name: /^Cobrar/ });
      await expect(charge).toBeInViewport();
      await expect(charge).toBeEnabled();
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
      await expectNoAxeViolations(page, `la venta de 10 líneas a ${size.name}`);
      // Se vacía la venta para no dejar líneas entre un tamaño y otro.
      for (let i = 0; i < PRODUCTS.length; i++) {
        await page
          .getByRole('button', { name: /^Quitar / })
          .first()
          .click();
        // Con la última línea quitada la tabla desaparece (venta vacía).
        if (i === PRODUCTS.length - 1) {
          await expect(page.getByRole('table', { name: 'Líneas de la venta' })).toHaveCount(0);
        } else {
          await expect(rows).toHaveCount(10 - i);
        }
      }
    });
  }
});

test('cierre de caja solo con el teclado', async ({ page }) => {
  await setUpAdmin(page);
  await page.getByLabel('Sucursal activa').selectOption('SC1');
  await expect(page.getByLabel('Sucursal activa')).toHaveValue('SC1');
  await openScreen(page, '/caja');
  const form = page.getByRole('form', { name: /^(Cerrar caja|Corregir el cierre de caja)$/ });
  await expect(form).toBeVisible();
  await tabTo(page, form.getByLabel('Efectivo contado (Bs)'));
  await page.keyboard.type('0');
  await tabTo(page, form.getByRole('button', { name: /^(Cerrar caja|Registrar corrección)$/ }));
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // El diálogo atrapa el foco y se cierra con Escape; Enter confirma desde el botón.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await tabTo(page, form.getByRole('button', { name: /^(Cerrar caja|Registrar corrección)$/ }));
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await expectNoAxeViolations(page, 'el diálogo de cierre de caja');
  await tabTo(page, dialog.getByRole('button', { name: /^Sí, (cerrar caja|registrar)/ }));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('group', { name: 'Cierre registrado' })).toBeVisible();
});
