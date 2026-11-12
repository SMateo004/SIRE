import { expect, test } from '@playwright/test';
import { resetAdmin } from './support/admin';

test('la web abre el login y la API real responde sin sesión', async ({ page }) => {
  const refresh = page.waitForResponse('**/api/v1/auth/refresh');
  await page.goto('/');

  expect((await refresh).status()).toBe(401);
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await expect(page).toHaveURL(/\/entrar$/);
});

test('la preparación entrega una temporal nueva para el admin del seed', () => {
  const first = resetAdmin();
  const second = resetAdmin();

  expect(first.length).toBeGreaterThanOrEqual(12);
  expect(second).not.toBe(first);
});
