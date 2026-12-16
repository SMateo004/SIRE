import {
  announceDatabaseTarget,
  createDatabase,
  type Database,
  HostConfirmationError,
} from '@sisrep/db';
import { parseArgs } from 'node:util';
import { ZodError } from 'zod';
import { ConfigError, loadCliConfig } from '../infra/config/index.js';
import { createPlatformAdmin, PlatformAdminError } from './platform-admin-core.js';

const USAGE =
  'Uso: pnpm create-platform-admin -- --username <usuario> --full-name "<nombre>" [--reset] [--confirm-host]';

export interface CreatePlatformAdminCliDeps {
  connect: (url: string) => { db: Database; pool: { end(): Promise<void> } };
  create: typeof createPlatformAdmin;
  write: (text: string) => void;
  writeError: (text: string) => void;
}

const defaultDeps: CreatePlatformAdminCliDeps = {
  connect: createDatabase,
  create: createPlatformAdmin,
  write: (text) => {
    process.stdout.write(text);
  },
  writeError: (text) => {
    console.error(text);
  },
};

// La contraseña temporal se muestra una sola vez; nunca se pasa por argumentos.
export async function runCreatePlatformAdmin(
  argv: string[],
  env: NodeJS.ProcessEnv,
  deps: CreatePlatformAdminCliDeps = defaultDeps,
): Promise<number> {
  try {
    const { values } = parseArgs({
      args: argv.filter((arg) => arg !== '--'),
      options: {
        username: { type: 'string' },
        'full-name': { type: 'string' },
        reset: { type: 'boolean', default: false },
        'confirm-host': { type: 'boolean', default: false },
      },
      strict: true,
    });
    const config = loadCliConfig(env);
    announceDatabaseTarget(config.databaseUrl, values['confirm-host'], deps.write);
    const { db, pool } = deps.connect(config.databaseUrl);
    try {
      const result = await deps.create(db, {
        username: values.username ?? '',
        ...(values['full-name'] !== undefined && { fullName: values['full-name'] }),
        reset: values.reset,
      });
      deps.write(
        [
          values.reset ? 'Acceso restablecido.' : 'Administrador de plataforma creado.',
          `  Usuario: ${values.username}`,
          `  Contraseña temporal (se muestra una sola vez): ${result.temporaryPassword}`,
          `  Vence: ${result.expiresAt.toISOString()}`,
          'En el primer ingreso (sin código de tienda) debe cambiarla y activar el 2FA.',
          '',
        ].join('\n'),
      );
    } finally {
      await pool.end();
    }
    return 0;
  } catch (error) {
    if (
      error instanceof PlatformAdminError ||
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
      deps.writeError(`No se pudo crear el administrador de plataforma. ${String(error)}`);
    }
    return 1;
  }
}
