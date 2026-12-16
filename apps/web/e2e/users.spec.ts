import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './support/axe';
import { sql } from './support/db';
import { setUpAdmin } from './support/flows';
import { freshTotp } from './support/totp';

// Usuarios y roles de punta a punta (OLEADA 3) contra la API real: el admin crea un vendedor, ve la
// contraseña temporal una sola vez, el vendedor entra y debe cambiarla, el admin lo desactiva y reactiva,
// y edita los permisos del rol Vendedor. La base se mira por SQL (solo lectura). axe en cada pantalla.
test.setTimeout(300_000);

const s = randomBytes(3).toString('hex');
const USERNAME = `vend.${s}`;
const FULL_NAME = `Vendedor Prueba ${s}`;

async function goTo(page: Page, screen: string) {
  await page
    .getByRole('navigation', { name: 'Mostrador' })
    .getByRole('link', { name: screen })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: screen })).toBeVisible();
  await expect(page.getByRole('main')).not.toHaveAttribute('aria-busy', 'true');
}

/** Si la API pide el paso reciente, escribe un código vigente; si no, no hace nada. */
async function maybeStepUp(page: Page, key: string) {
  const dialog = page.getByRole('dialog', { name: 'Confirma con tu código de autenticación' });
  try {
    await dialog.waitFor({ state: 'visible', timeout: 2_000 });
  } catch {
    return;
  }
  await dialog.getByLabel('Código de 6 dígitos').fill(await freshTotp(key));
  await dialog.getByRole('button', { name: 'Confirmar' }).click();
}

const statusOf = () =>
  sql<{ status: string }>('select status::text as status from app_user where username = $1', [
    USERNAME,
  ])[0]?.status;

test('usuarios: crear, entrar con la temporal, desactivar, reactivar y editar un rol', async ({
  page,
  browser,
}) => {
  const { key } = await setUpAdmin(page);
  let temporary = '';

  await test.step('crear un vendedor y ver la contraseña temporal una sola vez', async () => {
    await goTo(page, 'Usuarios');
    await expectNoAxeViolations(page, 'lista de usuarios');
    await page.getByRole('button', { name: 'Crear usuario' }).click();
    const dialog = page.getByRole('dialog', { name: 'Crear usuario' });
    await expect(dialog.getByRole('option', { name: 'Administrador' })).toHaveCount(0);
    await dialog.getByLabel(/^Usuario/).fill(USERNAME);
    await dialog.getByLabel('Nombre completo').fill(FULL_NAME);
    await dialog.getByLabel('Rol').selectOption({ label: 'Vendedor' });
    await dialog.getByLabel('Sucursal').selectOption({ label: 'Sucursal 1' });
    await expectNoAxeViolations(page, 'crear usuario');
    await dialog.getByRole('button', { name: 'Crear' }).click();
    await maybeStepUp(page, key);
    const secret = page.getByTestId('temporary-password');
    await expect(secret).toBeVisible();
    temporary = (await secret.textContent()) ?? '';
    expect(temporary.length).toBeGreaterThan(10);
    await expectNoAxeViolations(page, 'contraseña temporal');
    await page.getByRole('button', { name: 'Ya la anoté' }).click();
    await expect(page.getByTestId('temporary-password')).toHaveCount(0);
    await expect(page.getByRole('cell', { name: FULL_NAME, exact: true })).toBeVisible();
    expect(statusOf()).toBe('PENDING_PASSWORD_CHANGE');
  });

  await test.step('el vendedor entra con la temporal y debe cambiarla', async () => {
    const context = await browser.newContext();
    const seller = await context.newPage();
    await seller.goto('/entrar');
    await seller.getByLabel('Usuario').fill(USERNAME);
    await seller.getByLabel('Contraseña', { exact: true }).fill(temporary);
    await seller.getByRole('button', { name: 'Entrar' }).click();
    await expect(seller.getByLabel('Contraseña actual')).toBeVisible();
    await context.close();
  });

  await test.step('desactivar con motivo y reactivar con otra temporal', async () => {
    await page.getByRole('button', { name: `Administrar a ${FULL_NAME}` }).click();
    await page.getByRole('button', { name: 'Desactivar' }).click();
    const dialog = page.getByRole('dialog', { name: `Desactivar a ${FULL_NAME}` });
    await dialog.getByLabel('Motivo (obligatorio)').fill('Prueba de desactivación');
    await dialog.getByRole('button', { name: 'Desactivar' }).click();
    await maybeStepUp(page, key);
    await expect(page.getByRole('cell', { name: 'Desactivado' })).toBeVisible();
    expect(statusOf()).toBe('DISABLED');

    await page.getByRole('button', { name: 'Reactivar' }).click();
    await page
      .getByRole('dialog', { name: `¿Reactivar a ${FULL_NAME}?` })
      .getByRole('button', { name: 'Sí, reactivar' })
      .click();
    await maybeStepUp(page, key);
    const again = (await page.getByTestId('temporary-password').textContent()) ?? '';
    expect(again).not.toBe(temporary);
    await page.getByRole('button', { name: 'Ya la anoté' }).click();
    expect(statusOf()).toBe('PENDING_PASSWORD_CHANGE');
    // Ninguna contraseña queda en la auditoría.
    const leaks = sql<{ n: string }>(
      `select count(*)::text as n from audit_event where after::text like $1 or before::text like $1 or reason like $1`,
      [`%${again}%`],
    )[0]!.n;
    expect(leaks).toBe('0');
  });

  await test.step('dar y quitar un rol pide motivo y queda en la auditoría con el nombre del ADMIN', async () => {
    const panel = page.getByRole('region', { name: `Administrar a ${FULL_NAME}` });
    await expect(panel).toBeVisible();
    await panel.getByLabel('Rol', { exact: true }).selectOption({ label: 'Almacenista' });
    await panel.getByLabel('Sucursal').selectOption({ label: 'Sucursal 2' });
    await expect(panel.getByRole('button', { name: 'Asignar' })).toBeDisabled();
    await expectNoAxeViolations(page, 'asignar un rol');
    await panel.getByLabel('Motivo de la asignación (obligatorio)').fill('Ayuda en el almacén');
    await panel.getByRole('button', { name: 'Asignar' }).click();
    await maybeStepUp(page, key);
    const remove = panel.getByRole('button', { name: 'Quitar el rol Almacenista' });
    await expect(remove).toBeVisible();
    await remove.click();
    const dialog = page.getByRole('dialog', { name: `¿Quitar el rol Almacenista a ${FULL_NAME}?` });
    await dialog.getByRole('button', { name: 'Sí, quitar el rol' }).click();
    await expect(dialog.getByText(/Escribe el motivo/)).toBeVisible();
    await dialog.getByLabel('Motivo de quitar el rol (obligatorio)').fill('Terminó la ayuda');
    await dialog.getByRole('button', { name: 'Sí, quitar el rol' }).click();
    await maybeStepUp(page, key);
    await expect(remove).toHaveCount(0);
    const events = sql<{ action: string; reason: string; actor: string }>(
      `select e.action, e.reason, a.username as actor
         from audit_event e join app_user a on a.id = e.actor_user_id
        where e.action in ('role.assigned','role.unassigned')
          and e.entity_id = (select id::text from app_user where username = $1)
        order by e.occurred_at desc limit 2`,
      [USERNAME],
    );
    expect(events.map((e) => e.action)).toEqual(['role.unassigned', 'role.assigned']);
    expect(events[0]!.reason).toContain('Terminó la ayuda');
    expect(events[1]!.reason).toContain('Ayuda en el almacén');
    expect(new Set(events.map((e) => e.actor))).toEqual(new Set(['admin']));
  });

  await test.step('la matriz de roles: el administrador bloqueado y Vendedor editable', async () => {
    await goTo(page, 'Roles y permisos');
    await expect(page.getByText('Bloqueado', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Editar permisos de Administrador' }),
    ).toHaveCount(0);
    await expectNoAxeViolations(page, 'matriz de roles');
    await page.getByRole('button', { name: 'Editar permisos de Vendedor' }).click();
    const panel = page.getByRole('region', { name: 'Editar permisos de Vendedor' });
    await expect(panel.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled();
    const box = page.getByRole('checkbox', { name: 'Vendedor: venta.descuento' });
    const was = await box.isChecked();
    await box.setChecked(!was);
    await panel.getByLabel('Motivo del cambio (obligatorio)').fill('Prueba de permisos');
    await panel.getByRole('button', { name: 'Guardar cambios' }).click();
    await page
      .getByRole('dialog', { name: '¿Guardar los permisos de Vendedor?' })
      .getByRole('button', { name: 'Sí, guardar' })
      .click();
    await maybeStepUp(page, key);
    await expect(page.getByText('Permisos guardados.')).toBeVisible();
    // Se deja el rol como estaba.
    await page.getByRole('button', { name: 'Editar permisos de Vendedor' }).click();
    await page.getByRole('checkbox', { name: 'Vendedor: venta.descuento' }).setChecked(was);
    await page
      .getByRole('region', { name: 'Editar permisos de Vendedor' })
      .getByLabel('Motivo del cambio (obligatorio)')
      .fill('Se deja como estaba');
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await page
      .getByRole('dialog', { name: '¿Guardar los permisos de Vendedor?' })
      .getByRole('button', { name: 'Sí, guardar' })
      .click();
    await maybeStepUp(page, key);
    await expect(page.getByText('Permisos guardados.')).toBeVisible();
  });
});
