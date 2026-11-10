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
  CreateUserError,
  createUser,
  type CreateUserInput,
  type CreateUserResult,
  printCreatedUser,
} from './create-user-core.js';

const USAGE =
  'Uso: pnpm create-user -- --username <usuario> --full-name "<nombre>" --role <rol> [--branch <sucursal>] [--org <slug>] [--confirm] [--confirm-host]';

export interface CreateUserCliDeps {
  connect: (url: string) => { db: Database; pool: { end(): Promise<void> } };
  create: (db: Database, input: CreateUserInput) => Promise<CreateUserResult>;
  write: (text: string) => void;
  writeError: (text: string) => void;
}

const defaultDeps: CreateUserCliDeps = {
  connect: createDatabase,
  create: createUser,
  write: (text) => {
    process.stdout.write(text);
  },
  writeError: (text) => {
    console.error(text);
  },
};

// Devuelve el código de salida. Separado de create-user.ts para probarlo sin base de datos.
export async function runCreateUser(
  argv: string[],
  env: NodeJS.ProcessEnv,
  deps: CreateUserCliDeps = defaultDeps,
): Promise<number> {
  try {
    const { values } = parseArgs({
      // `pnpm create-user -- --username …` deja pasar el `--` literal: se ignora.
      args: argv.filter((arg) => arg !== '--'),
      options: {
        username: { type: 'string' },
        'full-name': { type: 'string' },
        role: { type: 'string' },
        branch: { type: 'string' },
        org: { type: 'string' },
        confirm: { type: 'boolean', default: false },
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
        fullName: values['full-name'] ?? '',
        role: values.role ?? '',
        ...(values.branch !== undefined && { branch: values.branch }),
        ...(values.org !== undefined && { organization: values.org }),
        confirm: values.confirm,
      });
      printCreatedUser(values.username ?? '', result, deps.write);
    } finally {
      await pool.end();
    }
    return 0;
  } catch (error) {
    if (
      error instanceof CreateUserError ||
      error instanceof ConfigError ||
      error instanceof HostConfirmationError
    ) {
      deps.writeError(error.message);
    } else if (error instanceof ZodError) {
      deps.writeError(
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
      deps.writeError(`${error.message}\n${USAGE}`);
    } else {
      deps.writeError('No se pudo crear el usuario.');
    }
    return 1;
  }
}
