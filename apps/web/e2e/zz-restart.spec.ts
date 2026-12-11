import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { addCatalogProduct, addStock, setMarginRules, sql } from './support/db';
import { setUpAdmin } from './support/flows';

// Corre al final de la suite (zz-): la API que arranca aquí reemplaza a la de Playwright y se detiene al
// terminar la prueba, así no queda ningún proceso huérfano.
// Reinicio de la API a mitad de una venta (OLEADA 5): la API se detiene con la venta armada, «Cobrar»
// falla con un aviso (sin perder las líneas), la API vuelve a arrancar y el MISMO cobro, reintentado,
// registra UNA sola venta (la llave de idempotencia se conserva tras el fallo de red) y la sesión
// sigue abierta aunque las llaves de firma cambien con el reinicio (el cliente renueva el acceso).
test.setTimeout(240_000);
const API_PORT = 3099;
const s = randomBytes(3).toString('hex');

function apiPid(): string | null {
  const out = execFileSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8' });
  for (const line of out.split('\n')) {
    if (line.includes(`:${API_PORT} `) && line.includes('LISTENING'))
      return line.trim().split(/\s+/).pop()!;
  }
  return null;
}

async function waitHealthy(ready: boolean) {
  for (let i = 0; i < 60; i++) {
    const ok = await fetch(`http://localhost:${API_PORT}/health/ready`).then(
      (r) => r.ok,
      () => false,
    );
    if (ok === ready) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`La API no quedó ${ready ? 'arriba' : 'abajo'}`);
}

test('reinicio de la API con la venta armada', async ({ page }) => {
  // Usa netstat y taskkill: solo corre en Windows (la PC de desarrollo); en CI se omite.
  test.skip(process.platform !== 'win32', 'Solo en Windows');
  // Con E2E_SINGLE_ORIGIN la API es la de producción (puerto 3098, llaves fijas): esta prueba es de la de desarrollo.
  test.skip(Boolean(process.env['E2E_SINGLE_ORIGIN']), 'Solo con la API de desarrollo');
  const NAME = `Repuesto reinicio ${s}`;
  addCatalogProduct(NAME, 'SC1', 'Z-R1', '80');
  addStock(NAME, 'SC1', 20, '30');
  setMarginRules('0.2', true);
  await setUpAdmin(page);
  await page.getByLabel('Sucursal activa').selectOption('SC1');
  await page.goto('/venta');
  const box = page.getByRole('combobox', { name: 'Agregar repuesto' });
  await box.fill(NAME.toLowerCase());
  await box.press('Enter');
  await expect(page.getByRole('listbox', { name: 'Agregar repuesto' })).toBeVisible();
  await box.press('Enter');
  await expect(page.getByRole('table', { name: 'Líneas de la venta' })).toContainText(NAME);

  // La API cae.
  const pid = apiPid();
  expect(pid, 'no se encontró la API en el puerto').not.toBeNull();
  execFileSync('taskkill', ['/F', '/PID', pid!]);
  await waitHealthy(false);

  await page.getByRole('button', { name: /^Cobrar/ }).click();
  await expect(page.locator('[role=alert]:not(:empty)').first()).toBeVisible();
  // La venta armada sigue ahí.
  await expect(page.getByRole('table', { name: 'Líneas de la venta' })).toContainText(NAME);

  // La API vuelve (mismo puerto, misma base; llaves de firma nuevas).
  const api = spawn('node', ['dist/main.js'], {
    cwd: '../api',
    env: { ...process.env, PORT: String(API_PORT), NODE_ENV: 'development', LOG_LEVEL: 'warn' },
    stdio: 'ignore',
    detached: true,
  });
  api.unref();
  try {
    await waitHealthy(true);

    await page.getByRole('button', { name: /^Cobrar/ }).click();
    const registered = page.getByText(/^Venta N\.º \d+ registrada\./);
    await expect(registered).toBeVisible();
    // Una sola venta con esa línea: el reintento no duplicó nada.
    const sales = sql<{ n: string }>(
      `select count(distinct s.id)::text as n from sale s join sale_item l on l.sale_id = s.id
       join product p on p.id = l.product_id where p.name = $1`,
      [NAME],
    );
    expect(sales[0]!.n).toBe('1');
  } finally {
    const pid2 = apiPid();
    if (pid2) execFileSync('taskkill', ['/F', '/PID', pid2]);
  }
});
