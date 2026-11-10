import { createDatabase } from '@sisrep/db';
import { parseArgs } from 'node:util';
import { ZodError } from 'zod';
import { ConfigError, loadCliConfig } from '../infra/config/index.js';
import { CreateUserError, createUser, printCreatedUser } from './create-user-core.js';

const USAGE =
  'Uso: pnpm create-user -- --username <usuario> --full-name "<nombre>" --role <rol> [--branch <sucursal>] [--org <slug>] [--confirm]';

let exitCode = 0;
try {
  const { values } = parseArgs({
    // `pnpm create-user -- --username …` deja pasar el `--` literal: se ignora.
    args: process.argv.slice(2).filter((arg) => arg !== '--'),
    options: {
      username: { type: 'string' },
      'full-name': { type: 'string' },
      role: { type: 'string' },
      branch: { type: 'string' },
      org: { type: 'string' },
      confirm: { type: 'boolean', default: false },
    },
    strict: true,
  });
  const config = loadCliConfig(process.env);
  const { db, pool } = createDatabase(config.databaseUrl);
  try {
    const result = await createUser(db, {
      username: values.username ?? '',
      fullName: values['full-name'] ?? '',
      role: values.role ?? '',
      ...(values.branch !== undefined && { branch: values.branch }),
      ...(values.org !== undefined && { organization: values.org }),
      confirm: values.confirm,
    });
    printCreatedUser(values.username ?? '', result);
  } finally {
    await pool.end();
  }
} catch (error) {
  exitCode = 1;
  if (error instanceof CreateUserError || error instanceof ConfigError) {
    console.error(error.message);
  } else if (error instanceof ZodError) {
    console.error(
      [
        'Datos inválidos:',
        ...error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`),
        USAGE,
      ].join('\n'),
    );
  } else if (
    error instanceof TypeError &&
    String((error as { code?: unknown }).code).startsWith('ERR_PARSE_ARGS')
  ) {
    console.error(`${error.message}\n${USAGE}`);
  } else {
    console.error('No se pudo crear el usuario.');
  }
}
process.exit(exitCode);
