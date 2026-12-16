import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Browser, expect, type Locator, type Page, test } from '@playwright/test';
import { freshTotp } from '../support/totp';
import { CAPTURE_VIEWPORT, capture, capturing, screenFindings } from './capturas';

// Ensayo del guion docs/demo-dueno.md contra una demo recién levantada (pnpm demo:ensayo). Sigue los
// pasos con los mismos textos que el guion y mide cada uno. Un paso que falla queda anotado y el
// ensayo sigue con los demás; al final, el test falla si alguno falló. El resumen (paso, resultado,
// segundos) queda en test-results/demo/pasos.json.

const DEMO_DIR = fileURLToPath(new URL('../../../../docs/demo/', import.meta.url));
const SUMMARY = fileURLToPath(new URL('../../test-results/demo/pasos.json', import.meta.url));

interface StepResult {
  paso: string;
  resultado: 'ok' | 'falla';
  segundos: number;
  limite: number;
  detalle?: string | undefined;
}

mkdirSync(fileURLToPath(new URL('../../test-results/demo/', import.meta.url)), { recursive: true });
const results: StepResult[] = [];
// Las dos ventanas, para guardar lo que mostraban cuando un paso falla.
const windows: Page[] = [];

/** Un paso del guion: anota si salió bien y cuánto tardó (con `limite` en segundos para «lento»). */
async function step(name: string, limit: number, work: () => Promise<void>) {
  const started = Date.now();
  try {
    await test.step(name, work);
    results.push({
      paso: name,
      resultado: 'ok',
      segundos: (Date.now() - started) / 1000,
      limite: limit,
    });
  } catch (error) {
    const snapshots = await Promise.all(
      windows.map(async (page, i) => {
        const aria = await page
          .locator('body')
          .ariaSnapshot({ timeout: 5_000 })
          .catch(() => '');
        return [`## Ventana ${i === 0 ? 'A (admin)' : 'B (vendedor)'}: ${page.url()}`, aria];
      }),
    );
    writeFileSync(
      SUMMARY.replace('pasos.json', `falla-${results.length + 1}.md`),
      [`# ${name}`, String(error), ...snapshots.flat()].join('\n\n'),
    );
    results.push({
      paso: name,
      resultado: 'falla',
      segundos: (Date.now() - started) / 1000,
      limite: limit,
      detalle: String(error instanceof Error ? error.message : error).split('\n')[0],
    });
  }
}

const newPassword = () => `frase ficticia ${randomBytes(9).toString('base64url')} de demo`;

async function changeTemporary(page: Page, username: string, temporary: string) {
  await page.goto('/entrar');
  await page.getByLabel('Usuario').fill(username);
  await page.getByLabel('Contraseña', { exact: true }).fill(temporary);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).toHaveURL(/\/cambiar-contrasena$/);
  const password = newPassword();
  await page.getByLabel('Contraseña actual').fill(temporary);
  await page.getByLabel('Contraseña nueva', { exact: true }).fill(password);
  await page.getByLabel('Repite la contraseña nueva').fill(password);
  await page.getByRole('button', { name: 'Cambiar contraseña' }).click();
}

async function newWindow(browser: Browser) {
  const context = await browser.newContext(capturing ? { viewport: CAPTURE_VIEWPORT } : {});
  return context.newPage();
}

const menu = (page: Page, name: string) => page.getByRole('link', { name, exact: true }).click();

test.setTimeout(15 * 60_000);

/** El guion promete el cursor ya puesto: se comprueba y se escribe como lo haría la persona. */
async function typeInFocused(page: Page, field: Locator, text: string) {
  await expect(field).toBeFocused();
  await page.keyboard.type(text);
}

/** Las sugerencias del buscador abierto (no las opciones ocultas de los selectores de la página). */
const suggestions = (page: Page) =>
  page.locator('[role="listbox"]:not([hidden]) [role="option"]').first();

/** Código, Enter (busca), esperar la lista como la esperaría la persona, Enter (agrega). */
async function addPart(page: Page, field: Locator, code: string) {
  await typeInFocused(page, field, code);
  await page.keyboard.press('Enter');
  await expect(suggestions(page)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(field).toHaveValue('');
}

test('guion de la demo con el dueño', async ({ browser }) => {
  let adminKey = '';
  const temporary = process.env['DEMO_PASSWORD'];
  if (!temporary) throw new Error('Falta DEMO_PASSWORD: corre el ensayo con pnpm demo:ensayo.');
  const a = await newWindow(browser);
  const b = await newWindow(browser);
  windows.push(a, b);
  if (capturing) {
    await b.goto('/entrar');
    await capture(b, '01-login');
  }

  // --- Antes de la reunión ---
  await step('Antes: admin cambia la contraseña y enrola el 2FA', 90, async () => {
    await changeTemporary(a, 'admin', temporary);
    await expect(a).toHaveURL(/\/enrolar-2fa$/);
    await a.getByRole('button', { name: 'Empezar' }).click();
    await a.getByRole('button', { name: 'No puedo escanear el código' }).click();
    const dialog = a.getByRole('dialog', { name: 'Clave para escribir a mano' });
    const key = (await dialog.locator('p').nth(1).textContent()) ?? '';
    adminKey = key;
    await dialog.getByRole('button', { name: 'Listo' }).click();
    await a.getByLabel('Código de 6 dígitos').fill(await freshTotp(key));
    await a.getByRole('button', { name: 'Activar' }).click();
    await expect(a.getByRole('listitem')).toHaveCount(10);
    await a.getByRole('button', { name: 'Ya los guardé' }).click();
    await expect(a.getByRole('heading', { name: 'Inicio' })).toBeVisible();
    // Con dos sucursales el admin (de organización) elige la activa; el vendedor solo tiene una.
    await a.getByLabel('Sucursal activa').selectOption('CEN');
    await expect(a.getByLabel('Sucursal activa')).toHaveValue('CEN');
  });

  await step('Antes: vendedor cambia la contraseña', 10, async () => {
    await changeTemporary(b, 'vendedor', temporary);
    await expect(b.getByText('Sesión iniciada como vendedor.')).toBeVisible();
  });

  await step('Antes: admin enciende «venta bajo el margen pide autorización»', 10, async () => {
    await menu(a, 'Configuración');
    await a.getByLabel('Vender bajo el margen mínimo pide autorización').check();
    await a.getByRole('button', { name: 'Guardar interruptor' }).click();
    await expect(a.getByText('Encendido: hace falta autorizar.')).toBeVisible();
  });

  // --- 1. Primera carga desde Excel, con errores a propósito ---
  await step('1. Importar Excel con errores: no carga nada y explica', 2, async () => {
    await menu(a, 'Importación');
    await a
      .getByLabel('Archivo de la plantilla (.xlsx o .csv)')
      .setInputFiles(`${DEMO_DIR}importacion-con-errores.xlsx`);
    await a.getByLabel('Sucursal del stock inicial').selectOption({ label: 'Casa central' });
    await a.getByRole('button', { name: 'Validar archivo' }).click();
    const lot = a.getByRole('article', { name: 'Lote importacion-con-errores.xlsx' });
    await expect(lot.getByRole('status')).toHaveText(
      'Con errores: corrige el archivo y súbelo de nuevo',
    );
    await expect(lot.getByText('Filas: 18. Errores: 13. Advertencias: 3.')).toBeVisible();
    await expect(lot.getByRole('table', { name: 'Incidencias por fila' })).toBeVisible();
    await capture(a, '05-importacion-errores');
  });

  await step('1. Importar Excel corregido, aceptar lo nuevo y aplicar', 20, async () => {
    await a
      .getByLabel('Archivo de la plantilla (.xlsx o .csv)')
      .setInputFiles(`${DEMO_DIR}importacion-corregida.xlsx`);
    await a.getByRole('button', { name: 'Validar archivo' }).click();
    const lot = a.getByRole('article', { name: 'Lote importacion-corregida.xlsx' });
    await expect(lot.getByRole('status').first()).toHaveText('Validado: listo para aplicar');
    await expect(lot.getByText(/Total valorizado: Bs 9\.440,00/)).toBeVisible();
    const accept = lot.getByRole('button', { name: 'Aceptar ubicaciones' });
    // Las casillas de las ubicaciones primero (habilitan su botón); después, las demás.
    for (const box of await lot.getByRole('checkbox').all()) {
      if ((await box.isEnabled()) && !(await box.isChecked())) await box.check();
    }
    await accept.click();
    for (const box of await lot.getByRole('checkbox').all()) {
      if ((await box.isEnabled()) && !(await box.isChecked())) await box.check();
    }
    await lot.getByRole('button', { name: 'Aplicar lote' }).click();
    // Aplicar crea productos y stock: se confirma en el diálogo.
    await a
      .getByRole('dialog', { name: '¿Aplicar el lote?' })
      .getByRole('button', { name: 'Sí, aplicar' })
      .click();
    await expect(
      a.getByText('Lote aplicado: 10 productos y 9 movimientos de stock inicial.'),
    ).toBeVisible({ timeout: 60_000 });
  });

  // --- 2. El precio lo aprueba el dueño ---
  await step('2. Aprobar el precio de IMP-007', 10, async () => {
    await menu(a, 'Productos');
    const search = a.getByRole('combobox', { name: 'Buscar un producto para editar' });
    // Sugiere al escribir: sin el primer Enter, la lista aparece sola y Enter la abre.
    await search.fill('IMP-007');
    await expect(suggestions(a)).toBeVisible();
    await search.press('Enter');
    await expect(a.getByText('Sin precio aprobado: el producto no se puede vender.')).toBeVisible();
    await a.getByLabel('Precio nuevo (Bs)').fill('1750');
    await a.getByLabel('Precio nuevo (Bs)').press('Tab');
    await a.keyboard.type('Precio de lanzamiento');
    await a.getByRole('button', { name: 'Aprobar precio' }).click();
    await expect(a.getByText('Precio vigente: Bs 1.750,00.')).toBeVisible();
  });

  // --- 3. Buscar como en el mostrador ---
  const searchBox = b.getByRole('textbox', { name: 'Buscar por código, nombre o vehículo' });
  await step('3. Buscar por OEM con espacio y minúsculas, y ver equivalentes', 2, async () => {
    await menu(b, 'Buscar repuestos');
    await typeInFocused(b, searchBox, '90915 yzze1');
    await b.keyboard.press('Enter');
    await expect(b.getByRole('cell', { name: 'A-01-1' }).first()).toBeVisible();
    await expect(b.getByText('Sin stock en ninguna sucursal')).toBeVisible();
    // Los equivalentes se muestran solos en la tarjeta sin stock (antes, con un botón).
    await expect(b.getByText('Idéntico').first()).toBeVisible();
    await capture(b, '02-busqueda-oem-equivalentes', { variants: true });
  });

  await step('3. Buscar por vehículo: corolla 2010 filtro aceite', 2, async () => {
    await searchBox.fill('corolla 2010 filtro aceite');
    await searchBox.press('Enter');
    await expect(
      b.getByText('Vehículo: Toyota Corolla 2010. Se muestran solo los repuestos compatibles.'),
    ).toBeVisible();
    await expect(b.getByText('Compatible', { exact: true }).first()).toBeVisible();
    await capture(b, '02-busqueda-vehiculo', { variants: true });
  });

  // --- 4. Compra con flete y costo real ---
  await step('4. Compra de 2 AMO-004 a Bs 390 con flete de Bs 300', 10, async () => {
    await menu(a, 'Compra');
    const add = a.getByRole('combobox', { name: 'Agregar repuesto a la compra' });
    await add.fill('AMO-004');
    await add.press('Enter');
    await expect(suggestions(a)).toBeVisible();
    await add.press('Enter');
    await a.keyboard.press('Tab');
    await a.keyboard.press('Control+A');
    await a.keyboard.type('2');
    await a.keyboard.press('Tab');
    await a.keyboard.press('Control+A');
    await a.keyboard.type('390');
    await a.getByRole('button', { name: 'Agregar costo adicional' }).click();
    await a.getByLabel('Tipo').last().selectOption({ label: 'Flete' });
    await a.getByLabel('Importe').last().fill('300');
    await a.getByLabel('Reparto').last().selectOption({ label: 'Por valor' });
    await expect(a.getByText(/Bs 540/).first()).toBeVisible();
    await a.getByRole('button', { name: 'Registrar compra' }).click();
    // Una compra no se anula: la pantalla pide confirmar antes de registrarla.
    await a
      .getByRole('dialog', { name: '¿Registrar la compra?' })
      .getByRole('button', { name: 'Sí, registrar' })
      .click();
    await expect(a.getByText('Compra registrada.')).toBeVisible();
  });

  // --- 5. Venta de 3 ítems solo con el teclado ---
  const saleField = b.getByRole('combobox', { name: 'Agregar repuesto' });
  await step('5. Venta de 3 ítems con el teclado y F9', 10, async () => {
    await menu(b, 'Venta rápida');
    for (const code of ['FIL-001', 'BUJ-001', 'COR-001']) await addPart(b, saleField, code);
    await b.keyboard.press('Tab');
    await b.keyboard.press('Tab');
    await b.keyboard.press('Tab');
    await b.keyboard.press('Control+A');
    await b.keyboard.type('4');
    await expect(b.getByText(/Bs 887,00/).first()).toBeVisible();
    await capture(b, '03-venta-tres-items', { wide: true, variants: true });
    await b.keyboard.press('F9');
    await expect(b.getByText(/Venta N\.º 1 registrada\. Cambio: Bs 0,00\./)).toBeVisible();
    await capture(b, '03-venta-cobrada', { variants: true });
  });

  // --- 6. Venta bajo el margen, con autorización del admin ---
  await step('6. Venta bajo el margen: cotización y autorización del admin', 20, async () => {
    // Ya en Venta rápida después del paso 5: el cursor quedó en «Agregar repuesto».
    await expect(b).toHaveURL(/\/venta$/);
    await addPart(b, saleField, 'AMO-004');
    await b.keyboard.press('F9');
    await expect(b.getByText(/necesita la autorización de un administrador/)).toBeVisible();
    await b.getByRole('button', { name: 'Guardar como cotización' }).click();
    await expect(b.getByText(/Cotización N\.º 1/).first()).toBeVisible();

    await menu(a, 'Cotización');
    await a.getByRole('button', { name: 'Abrir N.º 1' }).click();
    await a.getByRole('button', { name: 'Convertir en venta' }).click();
    const dialog = a.getByRole('dialog', { name: 'Autorizar venta bajo el margen' });
    await dialog.getByRole('textbox').first().fill('Cliente frecuente, precio de lista');
    await dialog.getByRole('button', { name: 'Autorizar y cobrar' }).click();
    await expect(a.getByText(/la venta N\.º 2 quedó bajo el margen mínimo/)).toBeVisible();
  });

  // --- 7. Cotización impresa ---
  await step('7. Imprimir la cotización N.º 1', 5, async () => {
    await menu(a, 'Cotización');
    await a.getByRole('button', { name: 'Abrir N.º 1' }).click();
    await a.evaluate(() => {
      const w = window as unknown as { printed: boolean };
      w.printed = false;
      window.print = () => {
        w.printed = true;
      };
    });
    await a.getByRole('button', { name: 'Imprimir' }).click();
    expect(await a.evaluate(() => (window as unknown as { printed: boolean }).printed)).toBe(true);
    await a.emulateMedia({ media: 'print' });
    await expect(a.getByText('Precios en bolivianos. No es una factura.')).toBeVisible();
    await expect(a.getByRole('navigation')).toBeHidden();
    await a.emulateMedia({ media: 'screen' });
  });

  // --- 8. Devolución y anulación ---
  const saleNumber = a.getByRole('textbox', { name: 'N.º de venta' });
  await step('8. Devolver una bujía de la venta N.º 1 por QR', 10, async () => {
    await menu(a, 'Anular o devolver');
    await typeInFocused(a, saleNumber, '1');
    await a.keyboard.press('Enter');
    await expect(a.getByRole('article', { name: 'Venta N.º 1' })).toBeVisible();
    const part = a.getByLabel('Repuesto que se devuelve');
    const option = await part
      .locator('option', { hasText: /buj[ií]a/i })
      .first()
      .textContent();
    await part.selectOption({ label: option ?? '' });
    await a.getByLabel('Cantidad').fill('1');
    await a.getByLabel('Forma de reintegro').selectOption({ label: 'QR' });
    await a.getByLabel('Motivo de la devolución').fill('Rosca dañada');
    await a.getByRole('button', { name: 'Registrar devolución' }).click();
    // Una devolución no se deshace: se confirma en el diálogo.
    await a
      .getByRole('dialog', { name: /¿Registrar la devolución/ })
      .getByRole('button', { name: 'Sí, devolver' })
      .click();
    await expect(a.getByText('Devolución registrada: Bs 111,00 a reintegrar.')).toBeVisible();
  });

  await step('8. Anular la venta N.º 2', 10, async () => {
    await saleNumber.fill('2');
    await saleNumber.press('Enter');
    await expect(a.getByRole('article', { name: 'Venta N.º 2' })).toBeVisible();
    await a
      .getByLabel(/Motivo/)
      .last()
      .fill('El cliente desistió');
    await a.getByRole('button', { name: 'Anular venta' }).click();
    await a.getByRole('button', { name: 'Sí, anular' }).click();
    await expect(a.getByText('Venta N.º 2 anulada.')).toBeVisible();
  });

  // --- 9. Cierre de caja ---
  await step('9. Cierre de caja con Bs 7 menos y motivo', 10, async () => {
    await menu(a, 'Caja del día');
    await a.getByRole('button', { name: 'Ver reporte' }).click();
    const expected = await a
      .getByText(/Efectivo esperado en caja/)
      .first()
      .textContent();
    const amount = /([\d.]+,\d{2})/.exec(expected ?? '')?.[1];
    if (!amount) throw new Error(`No se lee el efectivo esperado: ${expected}`);
    await capture(a, '06-caja-reporte');
    const counted = (Number(amount.replace(/\./g, '').replace(',', '.')) - 7).toFixed(2);
    await a.getByLabel('Efectivo contado (Bs)').fill(counted);
    await a.getByLabel('Motivo del cierre (obligatorio si hay diferencia)').fill('Faltan Bs 7');
    await a.getByRole('button', { name: 'Cerrar caja' }).click();
    // El cierre no se edita: se confirma con el resumen.
    await a
      .getByRole('dialog', { name: /¿Cerrar la caja del/ })
      .getByRole('button', { name: 'Sí, cerrar caja' })
      .click();
    await expect(a.getByText(/diferencia Bs -7,00\./)).toBeVisible();
    await capture(a, '06-caja-cerrada');
  });

  // --- 10. Transferencia entre sucursales ---
  await step(
    '10. Transferencia de 2 AMO-004: pedir, enviar y recibir con 1 de menos',
    30,
    async () => {
      // El pedido lo hace la sucursal que recibe: Sucursal Norte.
      await a.getByLabel('Sucursal activa').selectOption('NOR');
      await expect(a.getByLabel('Sucursal activa')).toHaveValue('NOR');
      await menu(a, 'Transferencias');
      await expect(a.getByText('Todavía no hay transferencias.')).toBeVisible();
      await a.getByRole('button', { name: 'Solicitar transferencia' }).click();
      await a.getByLabel('Se la pides a').selectOption({ label: 'Casa central' });
      const add = a.getByRole('combobox', { name: 'Agregar repuesto al pedido' });
      await add.fill('AMO-004');
      await add.press('Enter');
      await expect(suggestions(a)).toBeVisible();
      await add.press('Enter');
      await a.getByLabel(/^Cantidad de /).fill('2');
      await a.getByRole('button', { name: 'Solicitar transferencia' }).click();
      await a
        .getByRole('dialog', { name: '¿Solicitar la transferencia?' })
        .getByRole('button', { name: 'Sí, solicitar' })
        .click();
      await expect(a.getByRole('heading', { name: 'T-0001 · Solicitada' })).toBeVisible();

      // Casa central envía lo pedido: sale de su stock y queda en tránsito, sin venderse.
      await a.getByRole('button', { name: 'Enviar mercadería' }).click();
      await a
        .getByRole('dialog', { name: '¿Enviar la transferencia T-0001?' })
        .getByRole('button', { name: 'Sí, enviar' })
        .click();
      await expect(a.getByRole('heading', { name: 'T-0001 · Enviada, en tránsito' })).toBeVisible();
      await expect(a.getByText(/no se puede vender ni cuenta en el stock/)).toBeVisible();

      // Sucursal Norte recibe 1 de 2: el motivo es obligatorio y la ubicación se crea ahí.
      await a.getByLabel(/^Cantidad recibida de /).fill('1');
      await a.getByLabel(/^Motivo de la diferencia de /).fill('Una caja llegó rota');
      await a.getByLabel(/^Ubicación de /).selectOption({ label: 'Ubicación nueva…' });
      await a.getByLabel(/^Código de la ubicación nueva de /).fill('N-01-1');
      await a.getByRole('button', { name: 'Recibir mercadería' }).click();
      await a
        .getByRole('dialog', { name: '¿Recibir la transferencia T-0001?' })
        .getByRole('button', { name: 'Sí, recibir' })
        .click();
      await expect(
        a.getByRole('heading', { name: 'T-0001 · Recibida con diferencia' }),
      ).toBeVisible();
      await expect(
        a.getByText(/Faltan 1 unidad de .*siguen en tránsito hacia Sucursal Norte/),
      ).toBeVisible();
      await capture(a, '07-transferencia-diferencia', { screen: true });
      // De vuelta en Casa central para lo que sigue.
      await a.getByLabel('Sucursal activa').selectOption('CEN');
      await expect(a.getByLabel('Sucursal activa')).toHaveValue('CEN');
    },
  );

  await step('11. Resolver la diferencia de T-0001: reclamar y reponer al origen', 20, async () => {
    await menu(a, 'Transferencias');
    // Tras el paso 10 la ventana sigue en el detalle de T-0001; si no, se abre desde la lista.
    const resolveHeading = a.getByRole('heading', { name: 'Resolver la diferencia' });
    if (!(await resolveHeading.isVisible())) {
      await a
        .getByRole('row', { name: /Recibida con diferencia/ })
        .getByRole('button', { name: /^Abrir/ })
        .click();
    }
    await expect(resolveHeading).toBeVisible();
    await a.getByLabel('Qué se hace').selectOption({ label: 'Reclamar (queda pendiente)' });
    await a.getByLabel('Motivo o nota (obligatorio)').fill('Reclamado al transportista');
    await a.getByRole('button', { name: 'Registrar resolución' }).click();
    await a
      .getByRole('dialog', { name: 'Resolver la diferencia de T-0001' })
      .getByRole('button', { name: 'Registrar' })
      .click();
    await expect(a.getByText(/Reclamado al transportista/).first()).toBeVisible();
    await expect(a.getByText(/Faltan 1 unidad de/)).toBeVisible();
    await a.getByLabel('Qué se hace').selectOption({ label: 'Reponer al origen' });
    await a.getByLabel('Motivo o nota (obligatorio)').fill('Apareció en Casa central');
    await a.getByRole('button', { name: 'Registrar resolución' }).click();
    await a
      .getByRole('dialog', { name: 'Resolver la diferencia de T-0001' })
      .getByRole('button', { name: 'Registrar' })
      .click();
    await expect(a.getByText('Diferencia resuelta')).toBeVisible();
    await capture(a, '08-diferencia-resuelta', { screen: true });
  });

  await step(
    '12. Crear un vendedor, ver su contraseña temporal una vez y desactivarlo',
    20,
    async () => {
      const maybeStepUp = async () => {
        const dialog = a.getByRole('dialog', { name: 'Confirma con tu código de autenticación' });
        try {
          await dialog.waitFor({ state: 'visible', timeout: 2_000 });
        } catch {
          return;
        }
        await dialog.getByLabel('Código de 6 dígitos').fill(await freshTotp(adminKey));
        await dialog.getByRole('button', { name: 'Confirmar' }).click();
      };
      await menu(a, 'Usuarios');
      await a.getByRole('button', { name: 'Crear usuario' }).click();
      const create = a.getByRole('dialog', { name: 'Crear usuario' });
      await create.getByLabel(/^Usuario/).fill('vendedora.demo');
      await create.getByLabel('Nombre completo').fill('Vendedora de la demo');
      await create.getByLabel('Rol').selectOption({ label: 'Vendedor' });
      await create.getByLabel('Sucursal').selectOption({ index: 1 });
      await create.getByRole('button', { name: 'Crear' }).click();
      await maybeStepUp();
      await expect(a.getByTestId('temporary-password')).toBeVisible();
      await capture(a, '09-usuario-temporal', { screen: true });
      await a.getByRole('button', { name: 'Ya la anoté' }).click();
      await a.getByRole('button', { name: 'Administrar a Vendedora de la demo' }).click();
      await capture(a, '09b-usuario-administrar', { screen: true });
      await a.getByRole('button', { name: 'Desactivar' }).click();
      const off = a.getByRole('dialog', { name: 'Desactivar a Vendedora de la demo' });
      await off.getByLabel('Motivo (obligatorio)').fill('Ensayo de la demo');
      await off.getByRole('button', { name: 'Desactivar' }).click();
      await maybeStepUp();
      await expect(a.getByRole('cell', { name: 'Desactivado' })).toBeVisible();
      await menu(a, 'Roles y permisos');
      await expect(a.getByText('Bloqueado', { exact: true })).toBeVisible();
      await capture(a, '10-roles', { screen: true });
    },
  );

  await step(
    '13. Auditoría: filtrar por la acción de crear un usuario y abrir el detalle',
    10,
    async () => {
      await menu(a, 'Auditoría');
      await a.getByLabel('Acción').selectOption('user.created');
      await a.getByRole('button', { name: 'Filtrar' }).click();
      await expect(a.getByRole('row').nth(1)).toBeVisible();
      await a.getByRole('button', { name: 'Ver detalle de user.created' }).first().click();
      const detail = a.getByRole('dialog', { name: 'Detalle: user.created' });
      await expect(detail.getByText('Usuario: vendedora.demo')).toBeVisible();
      await capture(a, '11-auditoria', { screen: true });
      await detail.getByRole('button', { name: 'Cerrar' }).click();
    },
  );

  await step(
    '14. Crear el atributo «Lado» (izquierdo o derecho) para los repuestos',
    10,
    async () => {
      await menu(a, 'Atributos');
      await a.getByRole('button', { name: 'Crear atributo' }).click();
      const dialog = a.getByRole('dialog', { name: 'Crear atributo' });
      await dialog.getByLabel(/^Clave/).fill('lado');
      await dialog.getByLabel('Nombre que ve el vendedor').fill('Lado');
      await dialog.getByLabel('Tipo').selectOption('LIST');
      await dialog.getByLabel(/^Valores permitidos/).fill(['Izquierdo', 'Derecho'].join('\n'));
      await dialog.getByRole('checkbox', { name: 'Filtra en el buscador' }).check();
      await dialog.getByRole('button', { name: 'Guardar' }).click();
      await expect(a.getByText('Atributo guardado.')).toBeVisible();
      await expect(a.getByRole('row', { name: /Lado/ })).toContainText('Izquierdo, Derecho');
      await capture(a, '12-atributos', { screen: true });
    },
  );

  await step('15. Usar «Lado» en AMO-004 y filtrar la búsqueda por ese atributo', 10, async () => {
    await menu(a, 'Productos');
    const picker = a.getByRole('combobox', { name: 'Buscar un producto para editar' });
    await picker.fill('AMO-004');
    await picker.press('Enter');
    await a
      .getByRole('listbox', { name: 'Buscar un producto para editar' })
      .getByRole('option')
      .first()
      .click();
    const edit = a.getByRole('form', { name: /^Editar / });
    const name = await edit.getByLabel('Nombre', { exact: true }).inputValue();
    await edit.getByLabel('Lado').selectOption('Izquierdo');
    await edit.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(edit.getByText('Cambios guardados.')).toBeVisible();
    await capture(a, '13-producto-con-atributo', { screen: true });
    await menu(a, 'Buscar repuestos');
    const box = a.getByLabel('Buscar por código, nombre o vehículo');
    // El nombre trae años y se leería como un vehículo: se busca por la primera palabra.
    await box.fill(name.split(' ')[0]!);
    await box.press('Enter');
    const panel = a.getByRole('region', { name: 'Filtrar por' });
    await expect(panel.getByRole('button', { name: 'Izquierdo (1)' })).toBeVisible();
    await capture(a, '14-filtro-por-atributo', { screen: true });
    await panel.getByRole('button', { name: 'Izquierdo (1)' }).click();
    await expect(panel.getByRole('button', { name: 'Quitar filtros' })).toBeVisible();
  });

  // Fuera del guion, solo para las capturas: el stock por sucursal después de la demo.
  if (capturing) {
    await menu(a, 'Stock por sucursal');
    await expect(a.getByRole('row').nth(1)).toBeVisible();
    await capture(a, '04-stock');
  }

  writeFileSync(SUMMARY, JSON.stringify(results, null, 2));
  console.table(
    results.map((r) => ({
      paso: r.paso,
      resultado: r.resultado === 'ok' && r.segundos > r.limite ? 'lento' : r.resultado,
      segundos: r.segundos.toFixed(1),
      detalle: r.detalle ?? '',
    })),
  );
  expect(results.filter((r) => r.resultado === 'falla').map((r) => r.paso)).toEqual([]);
  expect(screenFindings).toEqual([]);
});
