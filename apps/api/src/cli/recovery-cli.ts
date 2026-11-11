import {
  announceDatabaseTarget,
  createDatabase,
  type Database,
  HostConfirmationError,
} from '@sisrep/db';
import { parseArgs } from 'node:util';
import { ConfigError, loadCliConfig } from '../infra/config/index.js';
import { AdminInvariantError } from '../modules/auth/index.js';
import { ResetMfaError, resetMfa } from './reset-mfa-core.js';
import {
  printTemporaryPassword,
  ResetPasswordError,
  type ResetPasswordResult,
  resetPassword,
} from './reset-password-core.js';
import { UnlockUserError, type UnlockUserResult, unlockUser } from './unlock-user-core.js';

// unlock-user, reset-password y reset-mfa: los tres reciben --username y --org, actúan sobre una
// cuenta y se corren en el servidor (runbook admin-bloqueado.md §4).

interface RecoveryInput {
  username: string;
  organization?: string | undefined;
}

export interface RecoveryCliDeps<R> {
  connect: (url: string) => { db: Database; pool: { end(): Promise<void> } };
  run: (db: Database, input: RecoveryInput) => Promise<R>;
  write: (text: string) => void;
  // `detail` solo lo usa unlock-user, que muestra el error inesperado completo.
  writeError: (text: string, detail?: unknown) => void;
}

interface RecoveryCommand<R> {
  name: string;
  missingUsername: (message: string) => Error;
  knownErrors: readonly (abstract new (...args: never[]) => Error)[];
  failure: string;
  showUnexpectedError: boolean;
  run: (db: Database, input: RecoveryInput) => Promise<R>;
  report: (username: string, result: R, write: (text: string) => void) => void;
}

const stdout = (text: string) => {
  process.stdout.write(text);
};
const stderr = (text: string, detail?: unknown) => {
  if (detail === undefined) console.error(text);
  else console.error(text, detail);
};

async function runRecovery<R>(
  command: RecoveryCommand<R>,
  argv: string[],
  env: NodeJS.ProcessEnv,
  deps: Partial<RecoveryCliDeps<R>>,
): Promise<number> {
  const usage = `Uso: pnpm ${command.name} -- --username <usuario> [--org <slug>] [--confirm-host]`;
  const write = deps.write ?? stdout;
  const writeError = deps.writeError ?? stderr;
  try {
    const { values } = parseArgs({
      // `pnpm <comando> -- --username …` deja pasar el `--` literal: se ignora.
      args: argv.filter((arg) => arg !== '--'),
      options: {
        username: { type: 'string' },
        org: { type: 'string' },
        'confirm-host': { type: 'boolean', default: false },
      },
      strict: true,
    });
    if (!values.username) throw command.missingUsername(`Falta --username.\n${usage}`);
    const config = loadCliConfig(env);
    announceDatabaseTarget(config.databaseUrl, values['confirm-host'], write);
    const { db, pool } = (deps.connect ?? createDatabase)(config.databaseUrl);
    try {
      const result = await (deps.run ?? command.run)(db, {
        username: values.username,
        organization: values.org,
      });
      command.report(values.username, result, write);
    } finally {
      await pool.end();
    }
    return 0;
  } catch (error) {
    if (
      error instanceof ConfigError ||
      error instanceof HostConfirmationError ||
      command.knownErrors.some((known) => error instanceof known)
    ) {
      writeError((error as Error).message);
    } else if (
      error instanceof TypeError &&
      String((error as { code?: unknown }).code).startsWith('ERR_PARSE_ARGS')
    ) {
      writeError(`${error.message}\n${usage}`);
    } else if (command.showUnexpectedError) {
      writeError(command.failure, error);
    } else {
      writeError(command.failure);
    }
    return 1;
  }
}

export const runUnlockUser = (
  argv: string[],
  env: NodeJS.ProcessEnv,
  deps: Partial<RecoveryCliDeps<UnlockUserResult>> = {},
) =>
  runRecovery(
    {
      name: 'unlock-user',
      missingUsername: (message) => new UnlockUserError(message),
      knownErrors: [UnlockUserError],
      failure: 'No se pudo desbloquear la cuenta.',
      showUnexpectedError: true,
      run: unlockUser,
      report: (username, result, write) => {
        write(
          `Cuenta "${username}": ${result.previousFailures} intentos fallidos desde el último acierto; el contador quedó en cero y la espera se reinició.\n`,
        );
      },
    },
    argv,
    env,
    deps,
  );

export const runResetPassword = (
  argv: string[],
  env: NodeJS.ProcessEnv,
  deps: Partial<RecoveryCliDeps<ResetPasswordResult>> = {},
) =>
  runRecovery(
    {
      name: 'reset-password',
      missingUsername: (message) => new ResetPasswordError(message),
      knownErrors: [ResetPasswordError, AdminInvariantError],
      failure: 'No se pudo resetear la contraseña.',
      showUnexpectedError: false,
      run: (db, input) => resetPassword(db, input),
      report: printTemporaryPassword,
    },
    argv,
    env,
    deps,
  );

export const runResetMfa = (
  argv: string[],
  env: NodeJS.ProcessEnv,
  deps: Partial<RecoveryCliDeps<{ userId: string }>> = {},
) =>
  runRecovery(
    {
      name: 'reset-mfa',
      missingUsername: (message) => new ResetMfaError(message),
      knownErrors: [ResetMfaError],
      failure: 'No se pudo borrar el 2FA.',
      showUnexpectedError: false,
      run: resetMfa,
      report: (username, _result, write) => {
        write(
          `2FA de "${username}" borrado. Sus sesiones quedaron cerradas; deberá enrolarlo de nuevo.\n`,
        );
      },
    },
    argv,
    env,
    deps,
  );
