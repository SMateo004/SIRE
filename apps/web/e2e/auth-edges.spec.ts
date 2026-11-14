import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { expectHome, setUpAdmin, signIn, signOutFromHome } from './support/flows';
import { freshTotp, totp } from './support/totp';

// Esperar un paso de TOTP nuevo puede tomar hasta 30 s por cada uso.
test.setTimeout(150_000);

const fictitious = () => `ficticia ${randomBytes(9).toString('base64url')}`;

test('un código del 2FA incorrecto se rechaza y el correcto entra', async ({ page }) => {
  const { password, key } = await setUpAdmin(page);
  await signOutFromHome(page);
  await signIn(page, password);
  await expect(page).toHaveURL(/\/verificar-2fa$/);

  // El código de hace 5 minutos: tiene el formato correcto, pero ya venció.
  const wrong = totp(key, Math.floor(Date.now() / 30_000) - 10);
  await page.getByLabel('Código de 6 dígitos').fill(wrong);
  await page.getByRole('button', { name: 'Verificar' }).click();
  await expect(page.getByText('Código incorrecto o vencido.')).toBeVisible();
  await expect(page).toHaveURL(/\/verificar-2fa$/);

  await page.getByLabel('Código de 6 dígitos').fill(await freshTotp(key));
  await page.getByRole('button', { name: 'Verificar' }).click();
  await expectHome(page);
});

test('con demasiados intentos el login espera la cuenta regresiva y vuelve a habilitarse', async ({
  page,
}) => {
  // Un usuario que no existe: la espera se calcula igual y no toca al admin de los otros tests.
  const username = `nadie-${randomBytes(6).toString('hex')}`;
  const entrar = page.getByRole('button', { name: 'Entrar' });
  const waiting = page.getByText('Demasiados intentos. Podrás volver a intentarlo en');

  await page.goto('/entrar');
  await page.getByLabel('Usuario').fill(username);
  // Desde el 3.er fallo cada intento espera 1, 2, 4… s: insistiendo enseguida llega el 429.
  let status = 0;
  for (let attempt = 0; attempt < 10 && status !== 429; attempt++) {
    await page.getByLabel('Contraseña', { exact: true }).fill(fictitious());
    const response = page.waitForResponse('**/api/v1/auth/login');
    await entrar.click();
    status = (await response).status();
  }

  await expect(waiting).toBeVisible();
  await expect(entrar).toBeDisabled();
  // Al terminar la cuenta regresiva el botón vuelve; el tope del par es de 30 s.
  await expect(entrar).toBeEnabled({ timeout: 35_000 });
  await expect(waiting).toBeHidden();
});

test('un código de recuperación entra una sola vez', async ({ page }) => {
  const { password, codes } = await setUpAdmin(page);
  const [first, second] = codes;

  async function enterWithRecoveryCode(code: string) {
    await signIn(page, password);
    await expect(page).toHaveURL(/\/verificar-2fa$/);
    await page.getByRole('button', { name: 'Usar un código de recuperación' }).click();
    await page.getByLabel('Código de recuperación').fill(code);
    await page.getByRole('button', { name: 'Verificar' }).click();
  }

  await signOutFromHome(page);
  await enterWithRecoveryCode(first!);
  await expectHome(page);

  await signOutFromHome(page);
  await enterWithRecoveryCode(first!);
  await expect(page.getByText('Código incorrecto o vencido.')).toBeVisible();
  await expect(page).toHaveURL(/\/verificar-2fa$/);

  await page.getByLabel('Código de recuperación').fill(second!);
  await page.getByRole('button', { name: 'Verificar' }).click();
  await expectHome(page);
});

test('salir en una pestaña cierra la sesión en la otra', async ({ page, context }) => {
  await setUpAdmin(page);
  const other = await context.newPage();
  await other.goto('/');
  await expectHome(other);

  await signOutFromHome(page);

  // Sin recargar: la otra pestaña recibe el aviso y vuelve al login.
  await expect(other.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await expect(other).toHaveURL(/\/entrar$/);
  await other.reload();
  await expect(other.getByRole('heading', { name: 'Entrar' })).toBeVisible();
});
