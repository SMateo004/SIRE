import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './support/axe';
import { setUpAdmin } from './support/flows';

// Pantalla de importación contra la API real: la plantilla se descarga, un archivo con errores
// muestra el reporte por fila, uno válido se acepta y se aplica, y después se revierte con motivo.
// axe en cada estado. Esperar un TOTP nuevo puede tomar hasta 30 s.
test.setTimeout(300_000);

const s = randomBytes(3).toString('hex').toUpperCase();
const HEADERS = [
  'Código interno',
  'OEM',
  'Proveedor',
  'Nombre',
  'Marca',
  'Categoría',
  'Vehículos compatibles (Marca, Modelo, años; otro vehículo)',
  'Ubicación',
  'Cantidad',
  'Costo unitario de compra',
  'Moneda',
  'Notas',
];
const BRAND = `Marca E2E ${s}`;
const CATEGORY = `Filtros E2E ${s}`;
const LOCATION = `IMP-E2E-${s}`;

const line = (fields: string[]) =>
  fields.map((f) => (/[",]/.test(f) ? `"${f.replaceAll('"', '""')}"` : f)).join(',');
const row = (code: string, currency = 'BOB') =>
  line([
    code,
    '',
    '',
    `Filtro importado ${code}`,
    BRAND,
    CATEGORY,
    '',
    LOCATION,
    '4',
    '12.50',
    currency,
    '',
  ]);
const csvFile = (name: string, rows: string[]) => ({
  name,
  mimeType: 'text/csv',
  buffer: Buffer.from([line(HEADERS), ...rows].join('\n'), 'utf8'),
});

async function upload(page: Page, file: ReturnType<typeof csvFile>) {
  const form = page.getByRole('form', { name: 'Subir archivo' });
  await form.getByLabel('Archivo de la plantilla (.xlsx o .csv)').setInputFiles(file);
  await form.getByRole('button', { name: 'Validar archivo' }).click();
  const panel = page.getByRole('article', { name: `Lote ${file.name}` });
  await expect(panel).toBeVisible();
  return panel;
}

test('importación: plantilla, reporte por fila, aplicar y revertir, sin fallos AA de axe', async ({
  page,
}) => {
  await setUpAdmin(page);
  await page
    .getByRole('navigation', { name: 'Mostrador' })
    .getByRole('link', { name: 'Importación' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Importación' })).toBeVisible();
  await expect(page.getByRole('main')).not.toHaveAttribute('aria-busy', 'true');
  await expectNoAxeViolations(page, 'la importación vacía');

  await test.step('la plantilla se descarga', async () => {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: 'Descargar la plantilla' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('plantilla-productos.xlsx');
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    const bytes = Buffer.concat(chunks);
    // Un xlsx es un zip: empieza con PK.
    expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');
  });

  await test.step('un archivo con errores muestra el reporte por fila y no se aplica', async () => {
    const panel = await upload(
      page,
      csvFile(`errores-${s}.csv`, [row(`E2E-OK-${s}`), row(`E2E-MAL-${s}`, 'USD')]),
    );
    await expect(
      panel.getByText('Con errores: corrige el archivo y súbelo de nuevo', { exact: true }),
    ).toBeVisible();
    const report = panel.getByRole('table', { name: 'Incidencias por fila' });
    const bad = report.getByRole('row').filter({ hasText: 'Moneda' });
    await expect(bad).toHaveCount(1);
    await expect(bad.getByRole('cell', { name: '3', exact: true })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Aplicar lote' })).toHaveCount(0);
    await expectNoAxeViolations(page, 'el reporte con errores');
  });

  await test.step('un archivo válido se acepta y se aplica', async () => {
    const name = `valido-${s}.csv`;
    const panel = await upload(page, csvFile(name, [row(`E2E-A-${s}`), row(`E2E-B-${s}`)]));
    await expect(panel.getByText('Validado: listo para aplicar', { exact: true })).toBeVisible();
    const apply = panel.getByRole('button', { name: 'Aplicar lote' });
    await expect(apply).toBeDisabled();
    await panel.getByRole('checkbox', { name: `${LOCATION} (2 filas)` }).check();
    await panel.getByRole('button', { name: 'Aceptar ubicaciones' }).click();
    await expect(apply).toBeEnabled();
    await panel.getByRole('checkbox', { name: `${BRAND} (2 filas)` }).check();
    await panel.getByRole('checkbox', { name: `${CATEGORY} (2 filas)` }).check();
    await expectNoAxeViolations(page, 'el lote validado');
    await apply.click();
    // Aplicar crea productos y stock: se confirma en el diálogo.
    await page
      .getByRole('dialog', { name: '¿Aplicar el lote?' })
      .getByRole('button', { name: 'Sí, aplicar' })
      .click();
    await expect(
      panel.getByText('Lote aplicado: 2 productos y 2 movimientos de stock inicial.'),
    ).toBeVisible();
    await expect(panel.getByText('Aplicado', { exact: true })).toBeVisible();
    await expectNoAxeViolations(page, 'el lote aplicado');
  });

  await test.step('el lote aplicado se revierte con motivo y confirmación', async () => {
    const form = page.getByRole('form', { name: 'Revertir un lote' });
    const option = form.getByRole('option', { name: new RegExp(`^valido-${s}\\.csv`) });
    const value = await option.getAttribute('value');
    expect(value, 'el lote aplicado está en la lista').toBeTruthy();
    await form.getByLabel('Lote que se revierte').selectOption(String(value));
    await form.getByLabel('Motivo de la reversión').fill('Carga de prueba E2E');
    await form.getByRole('button', { name: 'Revertir lote' }).click();
    // La confirmación es el diálogo común de la app (ConfirmDialog), ya no window.confirm.
    const confirm = page.getByRole('dialog', { name: '¿Revertir el lote?' });
    await expectNoAxeViolations(page, 'la confirmación de la reversión');
    await confirm.getByRole('button', { name: 'Sí, revertir' }).click();
    await expect(
      form.getByText('Lote revertido: 2 movimientos anulados y 2 productos discontinuados.'),
    ).toBeVisible();
    await expectNoAxeViolations(page, 'la reversión');
  });
});
