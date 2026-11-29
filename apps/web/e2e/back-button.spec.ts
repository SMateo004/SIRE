import { expect, test, type Page } from '@playwright/test';
import { expectHome, setUpAdmin, signIn, signOutFromHome } from './support/flows';
import { freshTotp } from './support/totp';

// Esperar un paso de TOTP nuevo puede tomar hasta 30 s por cada uso.
test.setTimeout(120_000);

/** Atrás varias veces: nunca sale de la app, ni vuelve al login, la clave o los códigos. */
async function expectBackStaysHome(page: Page) {
  for (let press = 0; press < 3; press++) {
    await page.goBack();
    await expectHome(page);
    // Ningún código de recuperación a la vista. Los enlaces del menú de Inicio también son ítems de
    // lista, pero llevan un enlace adentro.
    await expect(page.getByRole('listitem').filter({ hasNot: page.getByRole('link') })).toHaveCount(
      0,
    );
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
}

test('Atrás después de iniciar sesión se queda en Inicio', async ({ page }) => {
  // La pestaña empieza en about:blank, fuera de la app: Atrás no tiene que volver ahí.
  // Enrolamiento completo: login, cambio de contraseña, clave, códigos e Inicio.
  const { password, key } = await setUpAdmin(page);
  await expectBackStaysHome(page);

  // Entrada con TOTP.
  await signOutFromHome(page);
  await signIn(page, password);
  await page.getByLabel('Código de 6 dígitos').fill(await freshTotp(key));
  await page.getByRole('button', { name: 'Verificar' }).click();
  await expectHome(page);
  await expectBackStaysHome(page);

  // Recargar en Inicio no cambia nada.
  await page.reload();
  await expectHome(page);
  await expectBackStaysHome(page);
});
