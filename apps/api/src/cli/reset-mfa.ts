import { createDatabase } from '@sisrep/db';
import { parseArgs } from 'node:util';
import { ConfigError, loadCliConfig } from '../infra/config/index.js';
import { ResetMfaError, resetMfa } from './reset-mfa-core.js';

// Uso: pnpm reset-mfa -- --username <usuario> [--org <slug>]

const USAGE = 'Uso: pnpm reset-mfa -- --username <usuario> [--org <slug>]';

let exitCode = 0;
try {
  const { values } = parseArgs({
    // `pnpm reset-mfa -- --username …` deja pasar el `--` literal: se ignora.
    args: process.argv.slice(2).filter((arg) => arg !== '--'),
    options: { username: { type: 'string' }, org: { type: 'string' } },
    strict: true,
  });
  if (!values.username) throw new ResetMfaError(`Falta --username.\n${USAGE}`);
  const config = loadCliConfig(process.env);
  const { db, pool } = createDatabase(config.databaseUrl);
  try {
    await resetMfa(db, { username: values.username, organization: values.org });
    console.log(
      `2FA de "${values.username}" borrado. Sus sesiones quedaron cerradas; deberá enrolarlo de nuevo.`,
    );
  } finally {
    await pool.end();
  }
} catch (error) {
  exitCode = 1;
  if (error instanceof ResetMfaError || error instanceof ConfigError) {
    console.error(error.message);
  } else if (
    error instanceof TypeError &&
    String((error as { code?: unknown }).code).startsWith('ERR_PARSE_ARGS')
  ) {
    console.error(`${error.message}\n${USAGE}`);
  } else {
    console.error('No se pudo borrar el 2FA.');
  }
}
process.exit(exitCode);
