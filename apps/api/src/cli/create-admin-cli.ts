import {
  announceDatabaseTarget,
  createDatabase,
  type Database,
  HostConfirmationError,
} from '@sisrep/db';
import { parseArgs } from 'node:util';
import { ZodError } from 'zod';
import { ConfigError, loadCliConfig } from '../infra/config/index.js';
import {
  BootstrapAdminError,
  bootstrapAdmin,
  type BootstrapAdminInput,
  type BootstrapAdminResult,
} from './bootstrap-admin.js';

const USAGE =
  'Uso: pnpm create-admin -- --username <usuario> --full-name "<nombre>" [--org "<organización>"] [--slug <slug>] [--confirm-host]';

export interface CreateAdminCliDeps {
  connect: (url: string) => { db: Database; pool: { end(): Promise<void> } };
  bootstrap: (db: Database, input: BootstrapAdminInput) => Promise<BootstrapAdminResult>;
  write: (text: string) => void;
  writeError: (text: string) => void;
}

const defaultDeps: CreateAdminCliDeps = {
  connect: createDatabase,
  bootstrap: bootstrapAdmin,
  write: (text) => {
    process.stdout.write(text);
  },
  writeError: (text) => {
    console.error(text);
  },
};

// La contraseña temporal se genera y se muestra una sola vez; nunca se pasa por argumentos.
export async function runCreateAdmin(
  argv: string[],
  env: NodeJS.ProcessEnv,
  deps: CreateAdminCliDeps = defaultDeps,
): Promise<number> {
  try {
    const { values } = parseArgs({
      // `pnpm create-admin -- --org …` deja pasar el `--` literal: se ignora.
      args: argv.filter((arg) => arg !== '--'),
      options: {
        org: { type: 'string' },
        slug: { type: 'string' },
        username: { type: 'string' },
        'full-name': { type: 'string' },
        'central-name': { type: 'string' },
        'confirm-host': { type: 'boolean', default: false },
      },
      strict: true,
    });
    const config = loadCliConfig(env);
    announceDatabaseTarget(config.databaseUrl, values['confirm-host'], deps.write);
    const { db, pool } = deps.connect(config.databaseUrl);
    try {
      const result = await deps.bootstrap(db, {
        ...(values.org !== undefined && { organizationName: values.org }),
        ...(values.slug !== undefined && { organizationSlug: values.slug }),
        username: values.username ?? '',
        fullName: values['full-name'] ?? '',
        ...(values['central-name'] !== undefined && { centralBranchName: values['central-name'] }),
      });
      deps.write(
        [
          'Administrador creado.',
          `  Usuario: ${values.username}`,
          `  Sucursales: ${result.branchCodes.join(', ')}`,
          `  Contraseña temporal (se muestra una sola vez): ${result.temporaryPassword}`,
          `  Vence: ${result.expiresAt.toISOString()}`,
          'Debe cambiarla en el primer ingreso. Guárdala ahora; no queda registrada en ningún lado.',
          '',
        ].join('\n'),
      );
    } finally {
      await pool.end();
    }
    return 0;
  } catch (error) {
    if (
      error instanceof BootstrapAdminError ||
      error instanceof ConfigError ||
      error instanceof HostConfirmationError
    ) {
      deps.writeError(error.message);
    } else if (error instanceof ZodError) {
      deps.writeError(
        [
          'Datos inválidos:',
          ...error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`),
        ].join('\n'),
      );
    } else if (
      error instanceof TypeError &&
      String((error as { code?: unknown }).code).startsWith('ERR_PARSE_ARGS')
    ) {
      deps.writeError(`${error.message}\n${USAGE}`);
    } else {
      deps.writeError(`No se pudo crear el administrador. ${String(error)}`);
    }
    return 1;
  }
}
