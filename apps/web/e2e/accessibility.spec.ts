import { randomBytes } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { ADMIN, resetAdmin } from './support/admin';
import { expectHome, signOutFromHome, startEnrollment } from './support/flows';
import { freshTotp } from './support/totp';

// Esperar un paso de TOTP nuevo puede tomar hasta 30 s por cada uso.
test.setTimeout(150_000);

const WCAG_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Sin fallos AA de axe. El mensaje lista cada regla con sus elementos. */
async function expectNoAxeViolations(page: Page, where: string) {
  // Sin transiciones en curso: a mitad de una, axe mide un color intermedio que nadie ve fijo.
  await page.waitForFunction(() => document.getAnimations().length === 0);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  const summary = violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
  expect(summary, `axe en ${where}`).toEqual([]);
}

/** Llega al control solo con Tab, como alguien sin mouse, y deja el foco en él. */
async function tabTo(page: Page, target: Locator) {
  for (let press = 0; press < 15; press++) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target, 'no se llega con Tab').toBeFocused();
}

async function typeInto(page: Page, label: string, text: string) {
  await tabTo(page, page.getByLabel(label, { exact: true }));
  await page.keyboard.type(text);
}

async function press(page: Page, name: string) {
  await tabTo(page, page.getByRole('button', { name }));
  await page.keyboard.press('Enter');
}

test('recorrido completo por teclado, sin fallos AA de axe en cada pantalla', async ({ page }) => {
  const temporary = resetAdmin();
  const password = `frase ficticia ${randomBytes(9).toString('base64url')} de prueba`;

  await page.goto('/entrar');
  await expectNoAxeViolations(page, 'el login');
  await typeInto(page, 'Usuario', ADMIN);
  await typeInto(page, 'Contraseña', `${temporary}-no`);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Usuario o contraseña incorrectos')).toBeVisible();
  await expectNoAxeViolations(page, 'el login con error');
  await typeInto(page, 'Contraseña', temporary);
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/\/cambiar-contrasena$/);
  await expectNoAxeViolations(page, 'el cambio de contraseña');
  await typeInto(page, 'Contraseña actual', temporary);
  await typeInto(page, 'Contraseña nueva', password);
  await typeInto(page, 'Repite la contraseña nueva', password);
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/\/enrolar-2fa$/);
  await expectNoAxeViolations(page, 'el inicio del enrolamiento');
  await press(page, 'Empezar');
  await expect(page.locator('svg title')).toHaveText('Código QR para la app autenticadora');
  await expectNoAxeViolations(page, 'el QR');
  await press(page, 'No puedo escanear el código');
  const dialog = page.getByRole('dialog', { name: 'Clave para escribir a mano' });
  await expect(dialog).toBeVisible();
  await expectNoAxeViolations(page, 'el diálogo de la clave');
  const key = (await dialog.locator('p').nth(1).textContent()) ?? '';
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await typeInto(page, 'Código de 6 dígitos', await freshTotp(key));
  await page.keyboard.press('Enter');

  await expect(page.getByRole('listitem')).toHaveCount(10);
  await expectNoAxeViolations(page, 'los códigos de recuperación');
  const [recoveryCode] = await page.getByRole('listitem').allTextContents();
  await press(page, 'Ya los guardé');
  await expectHome(page);
  await expectNoAxeViolations(page, 'Inicio');

  await press(page, 'Salir');
  await expect(page).toHaveURL(/\/entrar$/);
  await typeInto(page, 'Usuario', ADMIN);
  await typeInto(page, 'Contraseña', password);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/verificar-2fa$/);
  await expectNoAxeViolations(page, 'la verificación con TOTP');
  await press(page, 'Usar un código de recuperación');
  await expectNoAxeViolations(page, 'la verificación con código de recuperación');
  await typeInto(page, 'Código de recuperación', recoveryCode!);
  await page.keyboard.press('Enter');
  await expectHome(page);
  await signOutFromHome(page);
});

test('sin fallos AA de axe con la cuenta regresiva del login', async ({ page }) => {
  await page.goto('/entrar');
  await page.getByLabel('Usuario').fill(`nadie-${randomBytes(6).toString('hex')}`);
  let status = 0;
  for (let attempt = 0; attempt < 10 && status !== 429; attempt++) {
    await page.getByLabel('Contraseña', { exact: true }).fill(randomBytes(9).toString('hex'));
    const response = page.waitForResponse('**/api/v1/auth/login');
    await page.getByRole('button', { name: 'Entrar' }).click();
    status = (await response).status();
  }
  await expect(page.getByText('Demasiados intentos. Podrás volver a intentarlo en')).toBeVisible();
  await expectNoAxeViolations(page, 'la cuenta regresiva');
});

test('con el diálogo abierto ningún control de la página recibe el foco, y vuelve al cerrar', async ({
  page,
}) => {
  await startEnrollment(page);
  const opener = page.getByRole('button', { name: 'No puedo escanear el código' });
  const dialog = page.getByRole('dialog', { name: 'Clave para escribir a mano' });
  // Dónde está el foco: dentro del diálogo, fuera de la página (el navegador) o en otro control.
  const focusPlace = () =>
    page.evaluate(() => {
      const active = document.activeElement;
      if (!active || active === document.body || active === document.documentElement)
        return 'fuera';
      return active.closest('dialog[open]')
        ? 'diálogo'
        : `página: ${active.outerHTML.slice(0, 80)}`;
    });

  for (const close of ['Escape', 'Listo'] as const) {
    await opener.focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    // Tab y Shift+Tab más veces que controles hay: el foco sale al navegador y vuelve al diálogo.
    for (const key of [...Array<string>(6).fill('Tab'), ...Array<string>(6).fill('Shift+Tab')]) {
      await page.keyboard.press(key);
      expect(['diálogo', 'fuera']).toContain(await focusPlace());
    }
    if (close === 'Escape') await page.keyboard.press('Escape');
    else await dialog.getByRole('button', { name: 'Listo' }).click();
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  }
});
