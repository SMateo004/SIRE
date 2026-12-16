import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './support/axe';
import { sql } from './support/db';
import { setUpAdmin } from './support/flows';

// Auditoría visible de punta a punta (OLEADA 3) contra la API real: el admin ve los eventos de su propia
// configuración, filtra por acción, abre un detalle y comprueba que no hay costos ni secretos. Siembra
// un evento con campos prohibidos por SQL para comprobar que la API los quita al leer.
test.setTimeout(300_000);

const s = randomBytes(3).toString('hex');
const ENTITY_ID = `fuga-${s}`;

async function goTo(page: Page, screen: string) {
  await page
    .getByRole('navigation', { name: 'Mostrador' })
    .getByRole('link', { name: screen })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: screen })).toBeVisible();
  await expect(page.getByRole('main')).not.toHaveAttribute('aria-busy', 'true');
}

test('auditoría: filtrar, abrir un detalle y no ver costos ni secretos', async ({ page }) => {
  await setUpAdmin(page);
  sql(
    `insert into audit_event (organization_id, category, action, entity_type, entity_id, before, after, reason)
     select id, 'domain', 'product.updated', 'product', $1,
            $2::jsonb,
            '{"price":"90","minMargin":"0.25","items":[{"productId":"p","averageCost":"41.2"}]}'::jsonb,
            'Prueba de fuga'
     from organization limit 1`,
    [
      ENTITY_ID,
      JSON.stringify({ name: 'Bujía', unitCost: '45.50', passwordHash: `argon2id-${s}` }),
    ],
  );

  await test.step('la lista muestra lo que pasó al enrolar al admin', async () => {
    await goTo(page, 'Auditoría');
    await expect(page.getByRole('table', { name: 'Eventos registrados' })).toBeVisible();
    await expectNoAxeViolations(page, 'auditoría');
  });

  await test.step('filtrar por entidad y abrir el detalle', async () => {
    await page.getByLabel('Identificador de la entidad').fill(ENTITY_ID);
    await page.getByRole('button', { name: 'Filtrar' }).click();
    await expect(page.getByRole('row')).toHaveCount(2);
    await page.getByRole('button', { name: 'Ver detalle de product.updated' }).click();
    const dialog = page.getByRole('dialog', { name: 'Detalle: product.updated' });
    await expect(dialog.getByText('Motivo: Prueba de fuga')).toBeVisible();
    await expect(dialog.getByText('Nombre: Bujía')).toBeVisible();
    await expect(dialog.getByText('Precio: 90')).toBeVisible();
    const text = (await dialog.textContent()) ?? '';
    for (const secret of ['45.50', 'argon2id', '0.25', '41.2']) expect(text).not.toContain(secret);
    await expectNoAxeViolations(page, 'detalle de auditoría');
    await dialog.getByRole('button', { name: 'Cerrar' }).click();
  });

  await test.step('quitar filtros y filtrar por una acción de seguridad', async () => {
    await page.getByRole('button', { name: 'Quitar filtros' }).click();
    await page.getByLabel('Acción').selectOption('mfa.enrolled');
    await page.getByRole('button', { name: 'Filtrar' }).click();
    // Con la acción de seguridad filtrada, la lista se rellena con eventos de seguridad (reintenta hasta verlos).
    await expect(page.getByText('· Seguridad')).not.toHaveCount(0);
  });
});
