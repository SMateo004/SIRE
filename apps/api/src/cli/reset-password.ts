import { createDatabase } from '@sisrep/db';
import { parseArgs } from 'node:util';
import { ConfigError, loadCliConfig } from '../infra/config/index.js';
import { AdminInvariantError } from '../modules/auth/index.js';
import {
  printTemporaryPassword,
  ResetPasswordError,
  resetPassword,
} from './reset-password-core.js';

// Uso: pnpm reset-password -- --username <usuario> [--org <slug>]

const USAGE = 'Uso: pnpm reset-password -- --username <usuario> [--org <slug>]';

let exitCode = 0;
try {
  const { values } = parseArgs({
    // `pnpm reset-password -- --username …` deja pasar el `--` literal: se ignora.
    args: process.argv.slice(2).filter((arg) => arg !== '--'),
    options: { username: { type: 'string' }, org: { type: 'string' } },
    strict: true,
  });
  if (!values.username) throw new ResetPasswordError(`Falta --username.\n${USAGE}`);
  const config = loadCliConfig(process.env);
  const { db, pool } = createDatabase(config.databaseUrl);
  try {
    const result = await resetPassword(db, {
      username: values.username,
      organization: values.org,
    });
    printTemporaryPassword(values.username, result);
  } finally {
    await pool.end();
  }
} catch (error) {
  exitCode = 1;
  if (
    error instanceof ResetPasswordError ||
    error instanceof ConfigError ||
    error instanceof AdminInvariantError
  ) {
    console.error(error.message);
  } else if (
    error instanceof TypeError &&
    String((error as { code?: unknown }).code).startsWith('ERR_PARSE_ARGS')
  ) {
    console.error(`${error.message}\n${USAGE}`);
  } else {
    console.error('No se pudo resetear la contraseña.');
  }
}
process.exit(exitCode);
