import { randomBytes } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { ADMIN, resetAdmin } from './admin';
import { freshTotp } from './totp';

export async function signIn(page: Page, password: string, username = ADMIN) {
  await page.goto('/entrar');
  await page.getByLabel('Usuario').fill(username);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

export async function expectHome(page: Page) {
  await expect(page.getByRole('heading', { name: 'Inicio' })).toBeVisible();
  await expect(page.getByText(`Sesión iniciada como ${ADMIN}.`)).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
}

/** Desde el login con la temporal hasta el comienzo del enrolamiento. Devuelve la contraseña nueva. */
export async function startEnrollment(page: Page): Promise<string> {
  const temporary = resetAdmin();
  const password = `frase ficticia ${randomBytes(9).toString('base64url')} de prueba`;
  await signIn(page, temporary);
  await page.getByLabel('Contraseña actual').fill(temporary);
  await page.getByLabel('Contraseña nueva', { exact: true }).fill(password);
  await page.getByLabel('Repite la contraseña nueva').fill(password);
  await page.getByRole('button', { name: 'Cambiar contraseña' }).click();
  await page.getByRole('button', { name: 'Empezar' }).click();
  return password;
}

/** Deja al admin con contraseña nueva y 2FA, en Inicio. Devuelve lo que hace falta para volver. */
export async function setUpAdmin(page: Page) {
  const password = await startEnrollment(page);
  await page.getByRole('button', { name: 'No puedo escanear el código' }).click();
  const dialog = page.getByRole('dialog', { name: 'Clave para escribir a mano' });
  const key = (await dialog.locator('p').nth(1).textContent()) ?? '';
  await dialog.getByRole('button', { name: 'Listo' }).click();
  await page.getByLabel('Código de 6 dígitos').fill(await freshTotp(key));
  await page.getByRole('button', { name: 'Activar' }).click();
  await expect(page.getByRole('listitem')).toHaveCount(10);
  const codes = await page.getByRole('listitem').allTextContents();
  await page.getByRole('button', { name: 'Ya los guardé' }).click();
  await expectHome(page);
  return { password, key, codes };
}

export async function signOutFromHome(page: Page) {
  await page.getByRole('button', { name: 'Salir' }).click();
  await expect(page).toHaveURL(/\/entrar$/);
}
