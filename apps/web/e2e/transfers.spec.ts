import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './support/axe';
import { addCatalogProduct, addStock, sql } from './support/db';
import { setUpAdmin } from './support/flows';

// Transferencias entre sucursales de punta a punta (OLEADA 2) contra la API real: el admin pide para
// Sucursal 2, envía desde Sucursal 1 menos de lo pedido, recibe con una diferencia y una ubicación
// nueva, y cancela otro pedido. El kardex se comprueba por SQL (solo lectura). axe en cada pantalla.
test.setTimeout(300_000);

const s = randomBytes(3).toString('hex');
const PART = `Rotula delantera Kalmar ${s}`;
const ZONE = `T-${s}`.toUpperCase();

async function goTo(page: Page, screen: string) {
  await page
    .getByRole('navigation', { name: 'Mostrador' })
    .getByRole('link', { name: screen })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: screen })).toBeVisible();
  await expect(page.getByRole('main')).not.toHaveAttribute('aria-busy', 'true');
}

const numbers = (productName: string, branchCode: string) =>
  sql<{ zone: string; transit: string }>(
    `select coalesce(sum(sb.quantity) filter (where l.kind = 'ZONE'), 0)::text as zone,
            coalesce(sum(sb.quantity) filter (where l.kind = 'IN_TRANSIT'), 0)::text as transit
     from product p
     join branch b on b.code = $2
     left join stock_balance sb on sb.product_id = p.id and sb.branch_id = b.id
     left join location l on l.id = sb.location_id
     where p.name = $1`,
    [productName, branchCode],
  )[0]!;

async function request(page: Page, quantity: string) {
  await page.getByRole('button', { name: 'Solicitar transferencia' }).click();
  await page.getByLabel('Se la pides a').selectOption({ label: 'Sucursal 1' });
  const box = page.getByRole('combobox', { name: 'Agregar repuesto al pedido' });
  await box.fill(PART);
  await box.press('Enter');
  await expect(page.getByRole('listbox', { name: 'Agregar repuesto al pedido' })).toBeVisible();
  await box.press('Enter');
  await page.getByLabel(`Cantidad de ${PART}`).fill(quantity);
  await expectNoAxeViolations(page, 'solicitar transferencia');
  await page.getByRole('button', { name: 'Solicitar transferencia' }).click();
  await page
    .getByRole('dialog', { name: '¿Solicitar la transferencia?' })
    .getByRole('button', { name: 'Sí, solicitar' })
    .click();
}

test('transferencia: solicitar, enviar menos, recibir con diferencia y cancelar otra', async ({
  page,
}) => {
  await setUpAdmin(page);
  addCatalogProduct(PART, 'SC1', 'T-ORIGEN', '120');
  addStock(PART, 'SC1', 10, '40');

  await test.step('lista vacía guiada y Sucursal 2 como destino', async () => {
    await page.getByLabel('Sucursal activa').selectOption('SC2');
    await goTo(page, 'Transferencias');
    await expect(page.getByText('Todavía no hay transferencias.')).toBeVisible();
    await expectNoAxeViolations(page, 'lista de transferencias vacía');
  });

  await test.step('solicitar 6 unidades a Sucursal 1', async () => {
    await request(page, '6');
    await expect(page.getByRole('heading', { name: /^T-\d{4} · Solicitada$/ })).toBeVisible();
    expect(numbers(PART, 'SC1')).toEqual({ zone: '10.000', transit: '0' });
  });

  await test.step('enviar 5 de 6: sale del origen y queda en tránsito, sin ser vendible', async () => {
    await page.getByLabel(`Cantidad que envías de ${PART}`).fill('5');
    await expectNoAxeViolations(page, 'enviar transferencia');
    await page.getByRole('button', { name: 'Enviar mercadería' }).click();
    const dialog = page.getByRole('dialog', { name: /¿Enviar la transferencia T-\d{4}\?/ });
    await expect(dialog).toContainText('quedan en tránsito hacia Sucursal 2');
    await dialog.getByRole('button', { name: 'Sí, enviar' }).click();
    await expect(page.getByRole('heading', { name: /Enviada, en tránsito$/ })).toBeVisible();
    await expect(page.getByText(/no se puede vender ni cuenta en el stock/)).toBeVisible();
    expect(numbers(PART, 'SC1')).toEqual({ zone: '5.000', transit: '0' });
    expect(numbers(PART, 'SC2')).toEqual({ zone: '0', transit: '5.000' });
  });

  await test.step('recibir 4 de 5 con motivo y una ubicación nueva', async () => {
    await page.getByLabel(`Cantidad recibida de ${PART}`).fill('4');
    await expect(page.getByText(`Escribe por qué llegó menos de ${PART}.`)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Recibir mercadería' })).toBeDisabled();
    await page.getByLabel(`Motivo de la diferencia de ${PART}`).fill('Una caja llegó rota');
    await page.getByLabel(`Ubicación de ${PART}`).selectOption({ label: 'Ubicación nueva…' });
    await page.getByLabel(`Código de la ubicación nueva de ${PART}`).fill(ZONE);
    await expectNoAxeViolations(page, 'recibir transferencia');
    await page.getByRole('button', { name: 'Recibir mercadería' }).click();
    const dialog = page.getByRole('dialog', { name: /¿Recibir la transferencia T-\d{4}\?/ });
    await expect(dialog).toContainText('Faltan 1');
    await dialog.getByRole('button', { name: 'Sí, recibir' }).click();
    await expect(page.getByRole('heading', { name: /Recibida con diferencia$/ })).toBeVisible();
    await expect(
      page.getByText(
        /Faltan 1 unidad de .*siguen en tránsito hacia Sucursal 2\. Motivo: Una caja llegó rota/,
      ),
    ).toBeVisible();
    expect(numbers(PART, 'SC2')).toEqual({ zone: '4.000', transit: '1.000' });
    // Entra con el costo del origen.
    const [cost] = sql<{ average_cost: string }>(
      `select pc.average_cost::text from product_cost pc
       join product p on p.id = pc.product_id and p.name = $1
       join branch b on b.id = pc.branch_id and b.code = 'SC2'`,
      [PART],
    );
    expect(Number(cost!.average_cost)).toBe(40);
  });

  await test.step('la lista filtra la diferencia pendiente', async () => {
    await page.getByRole('button', { name: 'Volver a la lista' }).click();
    await page.getByLabel('Solo con diferencia pendiente').check();
    const table = page.getByRole('table', { name: 'Transferencias entre sucursales' });
    await expect(table.getByText('Recibida con diferencia')).toBeVisible();
    await expectNoAxeViolations(page, 'lista de transferencias');
    await page.getByLabel('Solo con diferencia pendiente').uncheck();
  });

  await test.step('cancelar otro pedido con motivo', async () => {
    await request(page, '2');
    await expect(page.getByRole('heading', { name: /Solicitada$/ })).toBeVisible();
    await page.getByRole('button', { name: 'Cancelar transferencia' }).click();
    await expect(page.getByText('Escribe por qué se cancela.')).toBeVisible();
    await page.getByLabel('Motivo de la cancelación').fill('Ya no hace falta');
    await page.getByRole('button', { name: 'Cancelar transferencia' }).click();
    await page
      .getByRole('dialog', { name: /¿Cancelar la transferencia T-\d{4}\?/ })
      .getByRole('button', { name: 'Sí, cancelar' })
      .click();
    await expect(page.getByRole('heading', { name: /Cancelada$/ })).toBeVisible();
    expect(numbers(PART, 'SC1')).toEqual({ zone: '5.000', transit: '0' });
  });

  await test.step('resolver la diferencia: reclamar (sigue pendiente) y reponer al origen', async () => {
    await page.getByRole('button', { name: 'Volver a la lista' }).click();
    await page
      .getByRole('row', { name: /Recibida con diferencia/ })
      .getByRole('button', { name: /^Abrir/ })
      .click();
    await expect(page.getByRole('heading', { name: 'Resolver la diferencia' })).toBeVisible();
    await page.getByLabel('Qué se hace').selectOption({ label: 'Reclamar (queda pendiente)' });
    await page.getByLabel('Motivo o nota (obligatorio)').fill('Reclamado al transportista');
    await expectNoAxeViolations(page, 'resolver diferencia');
    await page.getByRole('button', { name: 'Registrar resolución' }).click();
    await page
      .getByRole('dialog', { name: /Resolver la diferencia de T-\d{4}/ })
      .getByRole('button', { name: 'Registrar' })
      .click();
    await expect(
      page.getByText(/Reclamar \(queda pendiente\) · 1 de .*Reclamado al transportista/),
    ).toBeVisible();
    // Un reclamo no mueve stock y la diferencia sigue pendiente.
    await expect(page.getByText(/Faltan 1 unidad de/)).toBeVisible();
    expect(numbers(PART, 'SC2')).toEqual({ zone: '4.000', transit: '1.000' });

    await page.getByLabel('Qué se hace').selectOption({ label: 'Reponer al origen' });
    await page.getByLabel('Motivo o nota (obligatorio)').fill('Apareció en el almacén de origen');
    await page.getByRole('button', { name: 'Registrar resolución' }).click();
    await page
      .getByRole('dialog', { name: /Resolver la diferencia de T-\d{4}/ })
      .getByRole('button', { name: 'Registrar' })
      .click();
    await expect(page.getByText('Diferencia resuelta')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Resolver la diferencia' })).toHaveCount(0);
    // Vuelve a la zona del origen y el tránsito queda en cero.
    expect(numbers(PART, 'SC1')).toEqual({ zone: '6.000', transit: '0' });
    expect(numbers(PART, 'SC2')).toEqual({ zone: '4.000', transit: '0.000' });
    await expectNoAxeViolations(page, 'diferencia resuelta');
  });
});
