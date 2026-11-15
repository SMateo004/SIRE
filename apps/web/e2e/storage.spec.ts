import { expect, test, type Page } from '@playwright/test';
import { expectHome, setUpAdmin, signIn, signOutFromHome } from './support/flows';
import { freshTotp } from './support/totp';

// Esperar un paso de TOTP nuevo puede tomar hasta 30 s por cada uso.
test.setTimeout(120_000);

const JWT = /eyJ[\w-]+\.[\w-]+\./;

/** Todo lo que la página puede guardar y leer desde JavaScript, como texto. */
function readableStorage(page: Page) {
  return page.evaluate(async () => {
    const entries = (storage: Storage) =>
      Object.keys(storage).map((key) => `${key}=${storage.getItem(key) ?? ''}`);
    return {
      localStorage: entries(localStorage),
      sessionStorage: entries(sessionStorage),
      indexedDB: (await indexedDB.databases()).map((database) => database.name ?? ''),
      caches: await caches.keys(),
      cookie: document.cookie,
    };
  });
}

test('ningún token queda en almacenamiento que lea JavaScript', async ({ page, context }) => {
  // Cada access token que entrega la API: login, cambio, enrolamiento, verificación y refresh.
  const tokens = new Set<string>();
  page.on('response', async (response) => {
    if (!response.url().includes('/api/v1/auth/')) return;
    const body: unknown = await response.json().catch(() => null);
    if (body && typeof body === 'object' && 'accessToken' in body) {
      tokens.add(String(body.accessToken));
    }
  });

  const { password, key } = await setUpAdmin(page);
  // Recargar renueva el token con la cookie, y salir y volver a entrar pasa por el 2FA.
  await page.reload();
  await expectHome(page);
  await signOutFromHome(page);
  await signIn(page, password);
  await page.getByLabel('Código de 6 dígitos').fill(await freshTotp(key));
  await page.getByRole('button', { name: 'Verificar' }).click();
  await expectHome(page);

  expect(tokens.size).toBeGreaterThanOrEqual(5);
  // Con booleanos: si falla, el informe nombra el almacenamiento pero no copia el token.
  for (const [area, content] of Object.entries(await readableStorage(page))) {
    const text = JSON.stringify(content);
    expect(
      [...tokens].some((token) => text.includes(token)),
      `token en ${area}`,
    ).toBe(false);
    expect(JWT.test(text), `JWT en ${area}`).toBe(false);
  }

  // La cookie de sesión existe, pero JavaScript no la lee.
  const cookies = await context.cookies();
  expect(cookies.length).toBeGreaterThan(0);
  for (const cookie of cookies) expect(cookie.httpOnly, cookie.name).toBe(true);
});
