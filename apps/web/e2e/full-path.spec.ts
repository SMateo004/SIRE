import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN, resetAdmin } from './support/admin';
import { freshTotp } from './support/totp';

// Esperar un paso de TOTP nuevo puede tomar hasta 30 s por cada uso.
test.setTimeout(120_000);

async function signIn(page: Page, password: string) {
  await page.goto('/entrar');
  await page.getByLabel('Usuario').fill(ADMIN);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

async function expectHome(page: Page) {
  await expect(page.getByRole('heading', { name: 'Inicio' })).toBeVisible();
  await expect(page.getByText(`Sesión iniciada como ${ADMIN}.`)).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
}

test('login, cambio de contraseña, enrolamiento del 2FA y entrada con TOTP', async ({ page }) => {
  const temporary = resetAdmin();
  const password = `frase ficticia ${randomBytes(9).toString('base64url')} de prueba`;

  // Login con la temporal: la API pide cambiarla.
  await signIn(page, temporary);
  await expect(page).toHaveURL(/\/cambiar-contrasena$/);

  await page.getByLabel('Contraseña actual').fill(temporary);
  await page.getByLabel('Contraseña nueva', { exact: true }).fill(password);
  await page.getByLabel('Repite la contraseña nueva').fill(password);
  await page.getByRole('button', { name: 'Cambiar contraseña' }).click();

  // Enrolamiento: la clave se lee del diálogo, como la escribiría alguien a mano.
  await expect(page).toHaveURL(/\/enrolar-2fa$/);
  await page.getByRole('button', { name: 'Empezar' }).click();
  await expect(page.locator('svg title')).toHaveText('Código QR para la app autenticadora');
  await page.getByRole('button', { name: 'No puedo escanear el código' }).click();
  const dialog = page.getByRole('dialog', { name: 'Clave para escribir a mano' });
  const key = (await dialog.locator('p').nth(1).textContent()) ?? '';
  expect(key).toMatch(/^[A-Z2-7]{4}( [A-Z2-7]{1,4})+$/);
  await dialog.getByRole('button', { name: 'Listo' }).click();

  await page.getByLabel('Código de 6 dígitos').fill(await freshTotp(key));
  await page.getByRole('button', { name: 'Activar' }).click();
  await expect(page.getByRole('listitem')).toHaveCount(10);
  await page.getByRole('button', { name: 'Ya los guardé' }).click();
  await expectHome(page);

  // Salir y volver a entrar: ahora la API pide el TOTP.
  await page.getByRole('button', { name: 'Salir' }).click();
  await expect(page).toHaveURL(/\/entrar$/);
  await signIn(page, password);
  await expect(page).toHaveURL(/\/verificar-2fa$/);
  await page.getByLabel('Código de 6 dígitos').fill(await freshTotp(key));
  await page.getByRole('button', { name: 'Verificar' }).click();
  await expectHome(page);
});
