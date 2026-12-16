import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { resetPassword } from './support/admin';
import { expectNoAxeViolations } from './support/axe';
import { addCatalogProduct, addStockRows, makeEquivalent, setMarginRules, sql } from './support/db';
import { setUpAdmin, signIn } from './support/flows';
import { freshTotp } from './support/totp';

// Flujo completo de mostrador contra la API real (W-29): alta de productos y precio, compra con
// flete y costo real, búsqueda con equivalentes y parecidos, venta por teclado, venta bajo el margen
// bloqueada para el vendedor, cotización imprimible y conversión autorizada por el ADMIN. axe en cada
// pantalla. Esperar un TOTP nuevo puede tomar hasta 30 s por cada uso.
test.setTimeout(600_000);

const SELLER = 'vendedor1';
const s = randomBytes(3).toString('hex');
const PAD_A = `Pastilla delantera Kalmar ${s}`;
const PAD_B = `Pastilla delantera Ventrix ${s}`;
const DISC = `Disco de freno Kalmar ${s}`;
const ROWS = `Paginado ${s}`;

async function goTo(page: Page, screen: string) {
  await page
    .getByRole('navigation', { name: 'Mostrador' })
    .getByRole('link', { name: screen })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: screen })).toBeVisible();
  await expect(page.getByRole('main')).not.toHaveAttribute('aria-busy', 'true');
}

async function chooseBranch(page: Page, code: string) {
  await page.getByLabel('Sucursal activa').selectOption(code);
  await expect(page.getByLabel('Sucursal activa')).toHaveValue(code);
}

/** Como en el mostrador: escribir, Enter busca, Enter agrega la primera opción. */
async function pick(page: Page, combobox: string, text: string) {
  const box = page.getByRole('combobox', { name: combobox });
  await box.fill(text);
  await box.press('Enter');
  await expect(page.getByRole('listbox', { name: combobox })).toBeVisible();
  await box.press('Enter');
}

/** Zona de Sucursal 2 donde entra el stock inicial del alta guiada. */
const SC2_ZONE = `S2-${s}`.toUpperCase();

/**
 * Alta guiada: una unidad de stock inicial en Sucursal 2 (al costo dado) y el precio escrito; después,
 * desde la edición, la zona en Sucursal 1, donde entra la compra del paso siguiente.
 */
async function createProduct(
  page: Page,
  product: { name: string; location: string; price: string; cost: string; oem?: string },
) {
  await goTo(page, 'Productos');
  const form = page.getByRole('form', { name: 'Nuevo producto' });
  await form.getByLabel('Nombre', { exact: true }).fill(product.name);
  if (product.oem) {
    await form.getByRole('button', { name: 'Agregar código' }).click();
    await form.getByLabel('Tipo del código 1').selectOption('OEM');
    await form.getByLabel('Código 1', { exact: true }).fill(product.oem);
  }
  await form.getByLabel('Sucursal del stock inicial').selectOption({ label: 'Sucursal 2' });
  const zone = form.getByLabel('Ubicación en Sucursal 2');
  // La primera vez la zona no existe: «Zona nueva…»; después se elige de la lista.
  if ((await zone.locator(`option[value="${SC2_ZONE}"]`).count()) > 0) {
    await zone.selectOption(SC2_ZONE);
  } else {
    await zone.selectOption({ label: 'Ubicación nueva…' });
    await form.getByLabel('Código de la ubicación nueva').fill(SC2_ZONE);
  }
  await form.getByLabel('Precio de compra unitario (Bs)').fill(product.cost);
  await form.getByLabel('Cantidad inicial').fill('1');
  await form.getByRole('radio', { name: 'Por precio' }).check();
  await form.getByLabel('Precio de venta (Bs)').fill(product.price);
  await expect(form.getByLabel('Precio y margen')).toContainText(`Bs ${product.price},00`);
  await expectNoAxeViolations(page, 'el alta guiada');
  await form.getByRole('button', { name: 'Crear producto' }).click();
  await expect(page.getByText(/^Producto creado: /)).toBeVisible();
  const edit = page.getByRole('form', { name: `Editar ${product.name}` });
  // La ubicación se elige de la lista; una nueva, con «Ubicación nueva…» (como en el alta).
  const place = edit.getByLabel('Ubicación en Sucursal 1');
  if ((await place.locator(`option[value="${product.location}"]`).count()) > 0) {
    await place.selectOption(product.location);
  } else {
    await place.selectOption({ label: 'Ubicación nueva…' });
    await edit.getByLabel('Código de la ubicación nueva en Sucursal 1').fill(product.location);
  }
  await edit.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(edit.getByText('Cambios guardados.')).toBeVisible();
}

test('mostrador: productos, compra, búsqueda, venta, cotización y autorización, sin fallos de axe', async ({
  page,
}) => {
  // Margen mínimo global del 20 % e interruptor encendido: bajo el mínimo hace falta autorizar.
  setMarginRules('0.2', true);
  let adminPassword = '';
  let adminKey = '';
  let quoteNumber = '';
  let sellerSale = '';
  let convertedSale = '';

  await test.step('ADMIN: alta guiada de productos con precio y su zona en Sucursal 1', async () => {
    ({ password: adminPassword, key: adminKey } = await setUpAdmin(page));
    await goTo(page, 'Productos');
    await chooseBranch(page, 'SC1');
    await createProduct(page, {
      name: PAD_A,
      location: 'E-1',
      price: '100',
      cost: '40',
      oem: `KAL-${s}`,
    });
    await expectNoAxeViolations(page, 'la edición del producto');
    // Sin stock en ninguna sucursal: el alta guiada siempre carga stock, así que va por el catálogo.
    addCatalogProduct(PAD_B, 'SC1', 'E-2', '100');
    // En Sucursal 2 entra a costo 19 (30 deja 20,67 %). En Sucursal 1 la compra lo trae a 40: ahí,
    // venderlo a 30 queda bajo el margen mínimo.
    await createProduct(page, { name: DISC, location: 'E-3', price: '30', cost: '19' });
    makeEquivalent(PAD_A, PAD_B, 'IDENTICAL');
    addStockRows('SC1', ROWS, 105);
  });

  await test.step('ADMIN: compra con flete y costo real, con vista previa', async () => {
    await goTo(page, 'Compra');
    await expect(page.getByText('La mercadería entra en Sucursal 1.')).toBeVisible();
    await pick(page, 'Agregar repuesto a la compra', PAD_A);
    await pick(page, 'Agregar repuesto a la compra', DISC);
    await page.getByLabel(`Cantidad de ${PAD_A}`).fill('10');
    await page.getByLabel(`Costo unitario de ${PAD_A} (Bs)`).fill('40');
    await page.getByLabel(`Cantidad de ${DISC}`).fill('5');
    await page.getByLabel(`Costo unitario de ${DISC} (Bs)`).fill('40');
    await page.getByRole('button', { name: 'Agregar costo adicional' }).click();
    await page.getByLabel('Importe del costo adicional 1 (Bs)').fill('2.00');
    // Flete de 2,00 por valor entre 400 y 200: 1,33 y 0,67 (el centavo va al mayor resto).
    const lines = page.getByRole('table', { name: 'Líneas de la compra' });
    await expect(lines.getByText('Bs 40,1330')).toBeVisible();
    await expect(lines.getByText('Bs 40,1340')).toBeVisible();
    await expectNoAxeViolations(page, 'la compra con vista previa');
    await page.getByRole('button', { name: 'Registrar compra' }).click();
    // Una compra no se anula: la pantalla pide confirmar antes de registrarla.
    await page
      .getByRole('dialog', { name: '¿Registrar la compra?' })
      .getByRole('button', { name: 'Sí, registrar' })
      .click();
    const done = page.getByRole('list', { name: 'Costo real por unidad' });
    await expect(done.getByRole('listitem')).toHaveText([
      `${PAD_A}: Bs 40,1330`,
      `${DISC}: Bs 40,1340`,
    ]);
  });

  await test.step('ADMIN: búsqueda con costo, equivalentes con stock y parecidos', async () => {
    await goTo(page, 'Buscar repuestos');
    const box = page.getByLabel('Buscar por código, nombre o vehículo');
    await box.fill(`pastilla delantera ${s}`);
    await box.press('Enter');
    const found = page.getByRole('list', { name: 'Coincidencias' });
    const a = found.getByRole('article', { name: PAD_A });
    await expect(a.getByText('Costo real: Bs 40,13')).toBeVisible();
    await expect(a.getByRole('row', { name: /Sucursal 1/ })).toHaveText('Sucursal 110E-1');
    const b = found.getByRole('article', { name: PAD_B });
    await expect(b.getByText('Sin stock en ninguna sucursal')).toBeVisible();
    // Los equivalentes se muestran solos en la tarjeta sin stock (antes, con un botón).
    const equivalents = b.getByRole('list', { name: 'Equivalentes con stock' });
    await expect(equivalents.getByRole('article', { name: PAD_A })).toContainText(
      'Sucursal 1: 10 · E-1',
    );
    await expectNoAxeViolations(page, 'la búsqueda con equivalentes');

    // Por código OEM, con otros separadores.
    await box.fill(`kal ${s}`);
    await box.press('Enter');
    // La primera tarjeta con ese nombre (la búsqueda anterior también lo mostraba como equivalente).
    await expect(
      found.getByRole('article', { name: PAD_A }).filter({ hasText: `OEM KAL-${s}` }),
    ).toHaveCount(1);

    // Con un error de tipeo no hay exactas: los dos aparecen como parecidos.
    await box.fill(`pastila delantera ${s}`);
    await box.press('Enter');
    const partial = page.getByRole('list', { name: 'Parecidos' });
    // Cada resultado es la tarjeta con el nombre en su encabezado. La de PAD_B (sin stock) carga sola
    // sus equivalentes, y PAD_A aparece también ahí como artículo sin encabezado: por nombre solo,
    // habría uno o dos artículos según cuándo termine esa carga.
    const result = (name: string) =>
      partial
        .getByRole('article')
        .filter({ has: page.getByRole('heading', { name, exact: true }) });
    await expect(result(PAD_A)).toBeVisible();
    await expect(result(PAD_B)).toBeVisible();
    await expect(
      result(PAD_B)
        .getByRole('list', { name: 'Equivalentes con stock' })
        .getByRole('article', { name: PAD_A }),
    ).toContainText('Sucursal 1: 10 · E-1');
    await page.getByRole('button', { name: 'Salir' }).click();
    await expect(page).toHaveURL(/\/entrar$/);
  });

  await test.step('vendedor: primera entrada y venta por teclado', async () => {
    const temporary = resetPassword(SELLER);
    const password = `frase ficticia ${randomBytes(9).toString('base64url')} de prueba`;
    await signIn(page, temporary, SELLER);
    await page.getByLabel('Contraseña actual').fill(temporary);
    await page.getByLabel('Contraseña nueva', { exact: true }).fill(password);
    await page.getByLabel('Repite la contraseña nueva').fill(password);
    await page.getByRole('button', { name: 'Cambiar contraseña' }).click();
    await expect(page.getByRole('heading', { name: 'Inicio' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Mostrador' })).not.toContainText('Compra');

    await goTo(page, 'Venta rápida');
    // El foco ya está en el cuadro: se vende sin tocar el mouse.
    const box = page.getByRole('combobox', { name: 'Agregar repuesto' });
    await expect(box).toBeFocused();
    await page.keyboard.type(PAD_A.toLowerCase());
    await page.keyboard.press('Enter');
    await expect(page.getByRole('listbox', { name: 'Agregar repuesto' })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('table', { name: 'Líneas de la venta' })).toContainText(PAD_A);
    await expectNoAxeViolations(page, 'la venta con una línea');
    await page.keyboard.press('F9');
    const registered = page.getByText(/^Venta N\.º \d+ registrada\. Cambio: Bs 0,00\.$/);
    await expect(registered).toBeVisible();
    sellerSale = /\d+/.exec((await registered.textContent()) ?? '')![0];
  });

  await test.step('vendedor: bajo el margen se bloquea y queda como cotización imprimible', async () => {
    await pick(page, 'Agregar repuesto', `disco de freno ${s}`);
    await page.keyboard.press('F9');
    await expect(page.getByText(/necesita la autorización de un administrador/)).toBeVisible();
    await page.getByRole('button', { name: 'Guardar como cotización' }).click();
    await expect(page).toHaveURL(/\/cotizacion\?id=/);
    const doc = page.getByRole('article', { name: /^Cotización N\.º \d+$/ });
    await expect(doc).toContainText(DISC);
    await expect(doc).toContainText('Total: Bs 30,00');
    quoteNumber = /\d+/.exec((await doc.getByRole('heading').textContent()) ?? '')![0];
    await expectNoAxeViolations(page, 'la cotización');
    await page.evaluate(() => {
      const w = window as unknown as { printed: number };
      w.printed = 0;
      window.print = () => {
        w.printed += 1;
      };
    });
    await page.getByRole('button', { name: 'Imprimir' }).click();
    expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);
  });

  await test.step('vendedor: sin costos y stock recorriendo todas las páginas', async () => {
    await goTo(page, 'Buscar repuestos');
    const box = page.getByLabel('Buscar por código, nombre o vehículo');
    await box.fill(PAD_A.toLowerCase());
    await box.press('Enter');
    await expect(page.getByRole('article', { name: PAD_A })).toBeVisible();
    await expect(page.getByText(/Costo real/)).toHaveCount(0);

    await goTo(page, 'Stock por sucursal');
    const table = page.getByRole('table', { name: 'Stock por sucursal' });
    await expect(table.getByRole('row').nth(1)).toBeVisible();
    // Cada "Cargar más" sigue el nextCursor de la página anterior hasta que no queda ninguno.
    let pages = 1;
    const more = page.getByRole('button', { name: 'Cargar más' });
    while (await more.isVisible()) {
      const before = await table.getByRole('row').count();
      await more.click();
      await expect.poll(() => table.getByRole('row').count()).toBeGreaterThan(before);
      pages += 1;
    }
    await expect(page.getByText(/^Se mostraron todas las filas \(\d+\)\.$/)).toBeVisible();
    expect(pages).toBeGreaterThan(1);
    const names = await table.getByRole('row').filter({ hasText: ROWS }).allTextContents();
    expect(names).toHaveLength(105);
    expect(new Set(names).size).toBe(105);
    await expectNoAxeViolations(page, 'el stock por sucursal');
    await page.getByRole('button', { name: 'Salir' }).click();
    await expect(page).toHaveURL(/\/entrar$/);
  });

  await test.step('ADMIN: convierte la cotización con el motivo de la autorización', async () => {
    await signIn(page, adminPassword);
    await page.getByLabel('Código de 6 dígitos').fill(await freshTotp(adminKey));
    await page.getByRole('button', { name: 'Verificar' }).click();
    await expect(page.getByRole('heading', { name: 'Inicio' })).toBeVisible();
    await goTo(page, 'Cotización');
    await chooseBranch(page, 'SC1');
    await page
      .getByRole('list', { name: 'Cotizaciones de la sucursal' })
      .getByRole('button', { name: `Abrir N.º ${quoteNumber}` })
      .click();
    await page.getByRole('button', { name: 'Convertir en venta' }).click();
    const dialog = page.getByRole('dialog', { name: 'Autorizar venta bajo el margen' });
    await expect(dialog).toBeVisible();
    await expectNoAxeViolations(page, 'el diálogo de autorización');
    await dialog.getByLabel('Motivo').fill('Cliente frecuente, autorizado en mostrador');
    await dialog.getByRole('button', { name: 'Autorizar y cobrar' }).click();
    const below = page.getByText(/quedó bajo el margen mínimo\. Queda registrada/);
    await expect(below).toBeVisible();
    await expect(page.getByText('Ya se convirtió en venta.')).toBeVisible();
    convertedSale = /N\.º (\d+)/.exec((await below.textContent()) ?? '')![1]!;
    // PD-12: la venta queda a nombre del vendedor que armó la cotización; el ADMIN, como autorizador.
    const [row] = sql<{ seller: string; session: string; authorizer: string }>(
      `select s.username as seller, x.username as session, a.username as authorizer
       from sale v join app_user s on s.id = v.seller_user_id
       join app_user x on x.id = v.session_user_id
       join app_user a on a.id = v.authorized_by_user_id
       where v.number = $1`,
      [Number(convertedSale)],
    );
    expect(row).toEqual({ seller: SELLER, session: 'admin', authorizer: 'admin' });
  });

  await test.step('ADMIN: devuelve parte de la venta del vendedor y anula la autorizada', async () => {
    await goTo(page, 'Anular o devolver');
    const number = page.getByLabel('N.º de venta');
    await expect(number).toBeFocused();
    await number.fill(sellerSale);
    await number.press('Enter');
    const sale = page.getByRole('article', { name: `Venta N.º ${sellerSale}` });
    await expect(sale.getByRole('table', { name: 'Repuestos de la venta' })).toContainText(PAD_A);
    const back = page.getByRole('form', { name: 'Registrar devolución' });
    await back.getByLabel('Forma de reintegro').selectOption('QR');
    await back.getByLabel('Motivo de la devolución').fill('Pastilla equivocada, caja cerrada');
    await expectNoAxeViolations(page, 'la devolución');
    await back.getByRole('button', { name: 'Registrar devolución' }).click();
    // Una devolución no se deshace: se confirma en el diálogo.
    await page
      .getByRole('dialog', { name: /¿Registrar la devolución/ })
      .getByRole('button', { name: 'Sí, devolver' })
      .click();
    await expect(page.getByText('Devolución registrada: Bs 100,00 a reintegrar.')).toBeVisible();
    await expect(sale.getByRole('list', { name: 'Devoluciones de la venta' })).toContainText(
      'Pastilla equivocada, caja cerrada',
    );
    // Con devoluciones, la venta ya no se anula.
    await expect(page.getByRole('form', { name: 'Anular la venta' })).toHaveCount(0);

    await number.fill(convertedSale);
    await number.press('Enter');
    const voidForm = page.getByRole('form', { name: 'Anular la venta' });
    await voidForm.getByLabel('Motivo de la anulación').fill('El cliente desistió');
    await voidForm.getByRole('button', { name: 'Anular venta' }).click();
    const confirm = page.getByRole('dialog', { name: `¿Anular la venta N.º ${convertedSale}?` });
    await expect(confirm).toBeVisible();
    await expectNoAxeViolations(page, 'la confirmación de la anulación');
    await confirm.getByRole('button', { name: 'Sí, anular' }).click();
    await expect(page.getByText(`Venta N.º ${convertedSale} anulada.`)).toBeVisible();
    await expect(
      page.getByText('Anulada: El cliente desistió. No admite devoluciones.'),
    ).toBeVisible();
    const [voided] = sql<{ status: string }>('select status from sale where number = $1', [
      Number(convertedSale),
    ]);
    expect(voided).toEqual({ status: 'VOIDED' });
  });
});
