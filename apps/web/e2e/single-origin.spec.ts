import { expect, test } from '@playwright/test';
import { expectHome, setUpAdmin, signIn, signOutFromHome } from './support/flows';
import { freshTotp } from './support/totp';

// PD-19, pendiente de CI: la API en NODE_ENV=production sirve también la web (WEB_ROOT), como en
// Render. Un solo origen: la cookie __Secure-sisrep_rt viaja sola, el refresh sobrevive a recargar la
// página, y /auth rechaza otro origen. Solo corre con E2E_SINGLE_ORIGIN=1 (playwright.config.ts).
test.skip(
  !process.env['E2E_SINGLE_ORIGIN'],
  'Solo con la API sirviendo la web (E2E_SINGLE_ORIGIN=1)',
);
test.setTimeout(180_000);

const REFRESH_COOKIE = '__Secure-sisrep_rt';

test('la web y la API en el mismo origen: cookie de sesión, recarga y salida', async ({
  page,
  baseURL,
}) => {
  const { password, key } = await setUpAdmin(page);

  // La cookie del refresh: del mismo origen, Secure, HttpOnly, SameSite=Strict y solo para /auth.
  // La cookie es de la ruta /api/v1/auth: Playwright filtra por URL completa, así que se pide con ella.
  const authUrl = new URL('/api/v1/auth', baseURL).toString();
  const cookies = await page.context().cookies(authUrl);
  const refresh = cookies.find((c) => c.name === REFRESH_COOKIE);
  expect(refresh).toMatchObject({
    domain: new URL(baseURL!).hostname,
    path: '/api/v1/auth',
    secure: true,
    httpOnly: true,
    sameSite: 'Strict',
  });

  // Recargar no pierde la sesión: el refresh viaja con la cookie, sin CORS.
  await page.reload();
  await expectHome(page);

  // Una ruta de la web abierta directo (sin pasar por el inicio) la sirve la API: index.html.
  await page.goto('/buscar');
  await expect(page.getByRole('heading', { level: 1, name: 'Buscar repuestos' })).toBeVisible();

  await page.goto('/');
  await signOutFromHome(page);
  expect((await page.context().cookies(authUrl)).some((c) => c.name === REFRESH_COOKIE)).toBe(
    false,
  );

  // Volver a entrar con 2FA, en el mismo origen.
  await signIn(page, password);
  await page.getByLabel('Código de 6 dígitos').fill(await freshTotp(key));
  await page.getByRole('button', { name: 'Verificar' }).click();
  await expectHome(page);
});

test('/auth rechaza otro origen, y una ruta de la API que no existe no cae en la web', async ({
  request,
  baseURL,
}) => {
  const foreign = await request.post('/api/v1/auth/refresh', {
    headers: { origin: 'https://otro-sitio.example' },
  });
  expect(foreign.status()).toBe(403);
  const sameOrigin = await request.post('/api/v1/auth/refresh', {
    headers: { origin: new URL(baseURL!).origin },
  });
  // Mismo origen sin cookie: 401, no 403.
  expect(sameOrigin.status()).toBe(401);

  const missing = await request.get('/api/v1/no-existe');
  expect(missing.status()).toBe(404);
  expect(missing.headers()['content-type']).toMatch(/json/);

  const page = await request.get('/venta');
  expect(page.status()).toBe(200);
  expect(page.headers()['content-type']).toMatch(/html/);
  expect(page.headers()['cache-control']).toBe('no-cache');
});
