import { parseArgs } from 'node:util';
import { announceDatabaseTarget, HostConfirmationError } from './database-target.js';
import { ownerConnectionString, runMigrations } from './migrate.js';

export interface MigrateCliDeps {
  migrate: (url: string) => Promise<void>;
  write: (text: string) => void;
  writeError: (text: string) => void;
}

const defaultDeps: MigrateCliDeps = {
  migrate: runMigrations,
  write: (text) => {
    process.stdout.write(text);
  },
  writeError: (text) => {
    console.error(text);
  },
};

// Devuelve el código de salida. Un fallo de la migración sigue saliendo como excepción.
export async function runMigrateCli(
  argv: string[],
  env: NodeJS.ProcessEnv,
  deps: MigrateCliDeps = defaultDeps,
): Promise<number> {
  let confirmHost: boolean;
  try {
    const { values } = parseArgs({
      // `pnpm db:migrate -- --confirm-host` deja pasar el `--` literal: se ignora.
      args: argv.filter((arg) => arg !== '--'),
      options: { 'confirm-host': { type: 'boolean', default: false } },
      strict: true,
    });
    confirmHost = values['confirm-host'];
  } catch (error) {
    deps.writeError(`${(error as Error).message}\nUso: pnpm db:migrate -- [--confirm-host]`);
    return 1;
  }
  const url = ownerConnectionString(env);
  try {
    announceDatabaseTarget(url, confirmHost, deps.write);
  } catch (error) {
    if (!(error instanceof HostConfirmationError)) throw error;
    deps.writeError(error.message);
    return 1;
  }
  await deps.migrate(url);
  deps.write('Migraciones aplicadas.\n');
  return 0;
}
