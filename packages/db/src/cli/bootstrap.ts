import { parseArgs } from 'node:util';
import { bootstrapRoles } from '../bootstrap.js';
import { announceDatabaseTarget, HostConfirmationError } from '../database-target.js';

// Uso: pnpm db:bootstrap -- [--confirm-host]. Crea o actualiza app_owner y app_rw (PD-18).
// DATABASE_ADMIN_URL: un usuario que pueda crear roles y sea dueño de la base (en Render, la URL que
// da la base; en una PC, el superusuario postgres). APP_RW_PASSWORD es obligatoria; con
// APP_OWNER_PASSWORD, app_owner puede entrar directo. No muestra contraseñas.
const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: { 'confirm-host': { type: 'boolean', default: false } },
  strict: true,
});
const adminUrl = process.env['DATABASE_ADMIN_URL'];
const appRwPassword = process.env['APP_RW_PASSWORD'];
if (!adminUrl || !appRwPassword) {
  console.error('Faltan DATABASE_ADMIN_URL o APP_RW_PASSWORD. No se conectó ni se escribió nada.');
  process.exit(1);
}
try {
  announceDatabaseTarget(adminUrl, values['confirm-host'], (text) => process.stdout.write(text));
} catch (error) {
  if (!(error instanceof HostConfirmationError)) throw error;
  console.error(error.message);
  process.exit(1);
}
const report = await bootstrapRoles(adminUrl, {
  appRwPassword,
  appOwnerPassword: process.env['APP_OWNER_PASSWORD'] || undefined,
});
const created = report.createdRoles.length > 0 ? report.createdRoles.join(' y ') : 'ninguno';
console.log(
  `Roles listos en la base ${report.database} (administrador: ${report.admin}). Creados: ${created}. ` +
    `app_owner ${report.appOwnerLogin ? 'entra con su contraseña' : 'no entra directo: se migra con la URL del administrador'}.`,
);
