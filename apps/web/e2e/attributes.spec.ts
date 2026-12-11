import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './support/axe';
import { addCatalogProduct, sql } from './support/db';
import { setUpAdmin } from './support/flows';

// Atributos de producto definidos por el admin, de punta a punta (OLEADA 3): crear una lista, cambiarla
// con motivo, comprobar que no se quita un valor ni el atributo cuando un producto ya los usa, y quitar
// uno sin uso. Los productos con valor se siembran por SQL.
test.setTimeout(300_000);

const s = randomBytes(3).toString('hex');
const KEY = `material_${s}`;
const LABEL = `Material ${s}`;
const PRODUCT = `Pastilla atributo ${s}`;

async function goTo(page: Page, screen: string) {
  await page
    .getByRole('navigation', { name: 'Mostrador' })
    .getByRole('link', { name: screen })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: screen })).toBeVisible();
  await expect(page.getByRole('main')).not.toHaveAttribute('aria-busy', 'true');
}

test('atributos: crear, cambiar con motivo y proteger lo que un producto usa', async ({ page }) => {
  await setUpAdmin(page);
  await goTo(page, 'Atributos');
  await expectNoAxeViolations(page, 'atributos');

  await test.step('crear un atributo de lista', async () => {
    await page.getByRole('button', { name: 'Crear atributo' }).click();
    const dialog = page.getByRole('dialog', { name: 'Crear atributo' });
    await expect(dialog.getByRole('button', { name: 'Guardar' })).toBeDisabled();
    await dialog.getByLabel(/^Clave/).fill(KEY);
    await dialog.getByLabel('Nombre que ve el vendedor').fill(LABEL);
    await dialog.getByLabel('Tipo').selectOption('LIST');
    await dialog.getByLabel(/^Valores permitidos/).fill('Acero\nAluminio');
    await expectNoAxeViolations(page, 'crear atributo');
    await dialog.getByRole('button', { name: 'Guardar' }).click();
    await expect(page.getByText('Atributo guardado.')).toBeVisible();
    await expect(page.getByRole('row', { name: new RegExp(LABEL) })).toContainText(
      'Acero, Aluminio',
    );
  });

  await test.step('un producto lo usa: no se quita el valor ni el atributo', async () => {
    addCatalogProduct(PRODUCT, 'SC1', `A-${s}`.toUpperCase(), '80');
    sql(`update product set attributes = jsonb_build_object($2::text, 'Acero') where name = $1`, [
      PRODUCT,
      KEY,
    ]);
    await page.reload();
    await page.getByRole('button', { name: `Editar ${LABEL}` }).click();
    const dialog = page.getByRole('dialog', { name: `Editar el atributo ${LABEL}` });
    await dialog.getByLabel(/^Valores permitidos/).fill('Aluminio');
    await dialog.getByLabel('Motivo (obligatorio)').fill('Sin acero');
    await dialog.getByRole('button', { name: 'Guardar' }).click();
    await expect(dialog.getByText(/Hay productos que usan «Acero»/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancelar' }).click();

    await page.getByRole('button', { name: `Quitar ${LABEL}` }).click();
    const remove = page.getByRole('dialog', { name: `¿Quitar el atributo ${LABEL}?` });
    await expect(remove.getByText('Lo usa 1 producto: no se puede quitar.')).toBeVisible();
    await remove.getByRole('button', { name: 'Cerrar' }).click();
  });

  await test.step('agregar un valor con motivo y verlo en la auditoría', async () => {
    await page.getByRole('button', { name: `Editar ${LABEL}` }).click();
    const dialog = page.getByRole('dialog', { name: `Editar el atributo ${LABEL}` });
    await dialog.getByLabel(/^Valores permitidos/).fill('Acero\nAluminio\nCobre');
    await dialog.getByLabel('Motivo (obligatorio)').fill('Se suma el cobre');
    await dialog.getByRole('button', { name: 'Guardar' }).click();
    await expect(page.getByText('Atributo guardado.')).toBeVisible();
    await expect(page.getByRole('row', { name: new RegExp(LABEL) })).toContainText('Cobre');
    const [event] = sql<{ reason: string }>(
      `select reason from audit_event where action = 'attribute.updated' and after->>'key' = $1`,
      [KEY],
    );
    expect(event?.reason).toBe('Se suma el cobre');
  });
});
