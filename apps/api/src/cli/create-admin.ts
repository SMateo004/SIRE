import { createDatabase } from '@sisrep/db';
import { parseArgs } from 'node:util';
import { ZodError } from 'zod';
import { ConfigError, loadCliConfig } from '../infra/config/index.js';
import { BootstrapAdminError, bootstrapAdmin } from './bootstrap-admin.js';

// Uso: pnpm create-admin -- --username <usuario> --full-name "<nombre>" [--org "<organización>"] [--slug <slug>]
// La contraseña temporal se genera y se muestra una sola vez; nunca se pasa por argumentos.

let exitCode = 0;
try {
  const { values } = parseArgs({
    // `pnpm create-admin -- --org …` deja pasar el `--` literal: se ignora.
    args: process.argv.slice(2).filter((arg) => arg !== '--'),
    options: {
      org: { type: 'string' },
      slug: { type: 'string' },
      username: { type: 'string' },
      'full-name': { type: 'string' },
      'central-name': { type: 'string' },
    },
    strict: true,
  });
  const config = loadCliConfig(process.env);
  const { db, pool } = createDatabase(config.databaseUrl);
  try {
    const result = await bootstrapAdmin(db, {
      ...(values.org !== undefined && { organizationName: values.org }),
      ...(values.slug !== undefined && { organizationSlug: values.slug }),
      username: values.username ?? '',
      fullName: values['full-name'] ?? '',
      ...(values['central-name'] !== undefined && { centralBranchName: values['central-name'] }),
    });
    console.log(
      [
        'Administrador creado.',
        `  Usuario: ${values.username}`,
        `  Sucursales: ${result.branchCodes.join(', ')}`,
        `  Contraseña temporal (se muestra una sola vez): ${result.temporaryPassword}`,
        `  Vence: ${result.expiresAt.toISOString()}`,
        'Debe cambiarla en el primer ingreso. Guárdala ahora; no queda registrada en ningún lado.',
      ].join('\n'),
    );
  } finally {
    await pool.end();
  }
} catch (error) {
  exitCode = 1;
  if (error instanceof BootstrapAdminError || error instanceof ConfigError) {
    console.error(error.message);
  } else if (error instanceof ZodError) {
    console.error(
      [
        'Datos inválidos:',
        ...error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`),
      ].join('\n'),
    );
  } else if (
    error instanceof TypeError &&
    String((error as { code?: unknown }).code).startsWith('ERR_PARSE_ARGS')
  ) {
    console.error(
      `${error.message}\nUso: pnpm create-admin -- --username <usuario> --full-name "<nombre>" [--org "<organización>"] [--slug <slug>]`,
    );
  } else {
    console.error('No se pudo crear el administrador.', error);
  }
}
process.exit(exitCode);
