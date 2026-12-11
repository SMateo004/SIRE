import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './support/axe';
import { setUpAdmin } from './support/flows';

// Criterio de la fase 1 (CLAUDE.md §5): el admin agrega una característica sin deploy y ya se usa.
// Crear un atributo filtrable, verlo como campo en el alta y en la edición de un producto, y filtrar
// por él en el buscador. No es obligatorio: los demás E2E dan de alta productos sin llenarlo.
test.setTimeout(300_000);

const s = randomBytes(3).toString('hex');
const KEY = `lado_${s}`;
const LABEL = `Lado ${s}`;
const BASE = `Pinza freno ${s}`;
const ZONE = `AT-${s}`.toUpperCase();

async function goTo(page: Page, screen: string) {
  await page
    .getByRole('navigation', { name: 'Mostrador' })
    .getByRole('link', { name: screen })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: screen })).toBeVisible();
  await expect(page.getByRole('main')).not.toHaveAttribute('aria-busy', 'true');
}

async function createWithSide(page: Page, name: string, side: string, newZone: boolean) {
  await goTo(page, 'Productos');
  const form = page.getByRole('form', { name: 'Nuevo producto' });
  await form.getByLabel('Nombre', { exact: true }).fill(name);
  await form.getByLabel(LABEL).selectOption(side);
  await form.getByLabel('Sucursal del stock inicial').selectOption({ label: 'Sucursal 2' });
  const zone = form.getByLabel('Ubicación en Sucursal 2');
  if (newZone) {
    await zone.selectOption({ label: 'Ubicación nueva…' });
    await form.getByLabel('Código de la ubicación nueva').fill(ZONE);
  } else {
    await zone.selectOption(ZONE);
  }
  await form.getByLabel('Precio de compra unitario (Bs)').fill('40');
  await form.getByLabel('Cantidad inicial').fill('1');
  await form.getByRole('radio', { name: 'Por precio' }).check();
  await form.getByLabel('Precio de venta (Bs)').fill('100');
  await expect(form.getByLabel('Precio y margen')).toContainText('Bs 100,00');
  await form.getByRole('button', { name: 'Crear producto' }).click();
  await expect(page.getByText(/^Producto creado: /)).toBeVisible();
}

test('atributos: se crea uno, aparece en el producto y filtra el buscador, sin deploy', async ({
  page,
}) => {
  await setUpAdmin(page);

  await test.step('el admin crea el atributo filtrable', async () => {
    await goTo(page, 'Atributos');
    await page.getByRole('button', { name: 'Crear atributo' }).click();
    const dialog = page.getByRole('dialog', { name: 'Crear atributo' });
    await dialog.getByLabel(/^Clave/).fill(KEY);
    await dialog.getByLabel('Nombre que ve el vendedor').fill(LABEL);
    await dialog.getByLabel('Tipo').selectOption('LIST');
    await dialog.getByLabel(/^Valores permitidos/).fill('Izquierdo\nDerecho');
    await dialog.getByRole('checkbox', { name: 'Filtra en el buscador' }).check();
    await dialog.getByRole('button', { name: 'Guardar' }).click();
    await expect(page.getByText('Atributo guardado.')).toBeVisible();
  });

  await test.step('el campo aparece en el alta y el producto lo guarda', async () => {
    await goTo(page, 'Productos');
    await expect(
      page.getByRole('form', { name: 'Nuevo producto' }).getByLabel(LABEL),
    ).toBeVisible();
    await expectNoAxeViolations(page, 'el alta con atributos');
    await createWithSide(page, `${BASE} I`, 'Izquierdo', true);
    const edit = page.getByRole('form', { name: `Editar ${BASE} I` });
    await expect(edit.getByLabel(LABEL)).toHaveValue('Izquierdo');
    await expectNoAxeViolations(page, 'la edición con atributos');
    await createWithSide(page, `${BASE} D`, 'Derecho', false);
  });

  await test.step('la edición cambia el valor y solo viaja eso', async () => {
    await goTo(page, 'Productos');
    await page.getByRole('combobox', { name: 'Buscar un producto para editar' }).fill(`${BASE} I`);
    await page.getByRole('combobox', { name: 'Buscar un producto para editar' }).press('Enter');
    await page.getByRole('option', { name: new RegExp(`${BASE} I`) }).click();
    const edit = page.getByRole('form', { name: `Editar ${BASE} I` });
    await edit.getByLabel(LABEL).selectOption('Derecho');
    await edit.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(edit.getByText('Cambios guardados.')).toBeVisible();
    await edit.getByLabel(LABEL).selectOption('Izquierdo');
    await edit.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(edit.getByText('Cambios guardados.')).toBeVisible();
  });

  await test.step('el buscador ofrece el atributo como filtro y lo aplica', async () => {
    await goTo(page, 'Buscar repuestos');
    await page.getByLabel('Buscar por código, nombre o vehículo').fill(BASE);
    await page.getByLabel('Buscar por código, nombre o vehículo').press('Enter');
    const results = page.getByRole('list', { name: 'Coincidencias' });
    await expect(results.getByRole('article')).toHaveCount(2);
    const panel = page.getByRole('region', { name: 'Filtrar por' });
    const group = panel.getByRole('group', { name: LABEL });
    await expect(group.getByRole('button', { name: 'Izquierdo (1)' })).toBeVisible();
    await expect(group.getByRole('button', { name: 'Derecho (1)' })).toBeVisible();
    await expectNoAxeViolations(page, 'la búsqueda con filtros');

    await group.getByRole('button', { name: 'Derecho (1)' }).click();
    await expect(results.getByRole('article')).toHaveCount(1);
    await expect(results.getByRole('article', { name: `${BASE} D` })).toBeVisible();
    await expect(group.getByRole('button', { name: 'Derecho (1)' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await panel.getByRole('button', { name: 'Quitar filtros' }).click();
    await expect(results.getByRole('article')).toHaveCount(2);
  });
});
