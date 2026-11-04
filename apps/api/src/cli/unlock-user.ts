import { createDatabase } from '@sisrep/db';
import { parseArgs } from 'node:util';
import { ConfigError, loadCliConfig } from '../infra/config/index.js';
import { UnlockUserError, unlockUser } from './unlock-user-core.js';

// Uso: pnpm unlock-user -- --username <usuario> [--org <slug>]

const USAGE = 'Uso: pnpm unlock-user -- --username <usuario> [--org <slug>]';

let exitCode = 0;
try {
  const { values } = parseArgs({
    // `pnpm unlock-user -- --username …` deja pasar el `--` literal: se ignora.
    args: process.argv.slice(2).filter((arg) => arg !== '--'),
    options: { username: { type: 'string' }, org: { type: 'string' } },
    strict: true,
  });
  if (!values.username) throw new UnlockUserError(`Falta --username.\n${USAGE}`);
  const config = loadCliConfig(process.env);
  const { db, pool } = createDatabase(config.databaseUrl);
  try {
    const result = await unlockUser(db, { username: values.username, organization: values.org });
    console.log(
      `Cuenta "${values.username}": ${result.previousFailures} intentos fallidos desde el último acierto; el contador quedó en cero y la espera se reinició.`,
    );
  } finally {
    await pool.end();
  }
} catch (error) {
  exitCode = 1;
  if (error instanceof UnlockUserError || error instanceof ConfigError) {
    console.error(error.message);
  } else if (
    error instanceof TypeError &&
    String((error as { code?: unknown }).code).startsWith('ERR_PARSE_ARGS')
  ) {
    console.error(`${error.message}\n${USAGE}`);
  } else {
    console.error('No se pudo desbloquear la cuenta.', error);
  }
}
process.exit(exitCode);
