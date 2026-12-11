import { expect, test, type Page } from '@playwright/test';
import { startEnrollment } from './support/flows';

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

/** Rueda sobre el fondo y Av Pág; devuelve cuánto se movió la página. */
async function tryToScroll(page: Page): Promise<number> {
  const before = await scrollY(page);
  await page.mouse.move(5, 5);
  await page.mouse.wheel(0, 500);
  await page.keyboard.press('PageDown');
  // Sin evento que esperar cuando la página no se mueve: se esperan 30 cuadros de pantalla, que es lo
  // que tardaría el desplazamiento suave si ocurriera (no un tiempo fijo: sigue al ritmo del navegador).
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let frames = 0;
        const tick = () => (++frames >= 30 ? resolve() : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }),
  );
  return (await scrollY(page)) - before;
}

test('con el diálogo abierto, la página de fondo no se desplaza', async ({ page }) => {
  // Una ventana baja, para que la pantalla del enrolamiento sea más alta que ella.
  await page.setViewportSize({ width: 800, height: 320 });
  await startEnrollment(page);
  await expect(page.locator('svg title')).toHaveText('Código QR para la app autenticadora');
  expect(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight)).toBe(true);

  const button = page.getByRole('button', { name: 'No puedo escanear el código' });
  await button.click();
  const dialog = page.getByRole('dialog', { name: 'Clave para escribir a mano' });
  await expect(dialog).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));

  expect(await tryToScroll(page)).toBe(0);

  // Al cerrarlo, la página vuelve a desplazarse.
  await dialog.getByRole('button', { name: 'Listo' }).click();
  await expect(dialog).toBeHidden();
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await tryToScroll(page)).toBeGreaterThan(0);
});
