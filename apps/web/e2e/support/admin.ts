import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Los E2E usan el admin ficticio del seed de desarrollo (scripts/e2e-db.sh).
export const ADMIN = 'admin';

const API_DIR = fileURLToPath(new URL('../../../api/', import.meta.url));

function cli(script: string, username = ADMIN): string {
  return execFileSync(process.execPath, [`dist/cli/${script}.js`, '--username', username], {
    cwd: API_DIR,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** Deja al admin sin 2FA y con una contraseña temporal nueva, y devuelve la temporal. */
export function resetAdmin(): string {
  try {
    cli('reset-mfa');
  } catch (error) {
    // La primera vez el admin todavía no tiene 2FA.
    if (!String((error as { stderr?: unknown }).stderr).includes('no tiene 2FA')) throw error;
  }
  const output = cli('reset-password');
  const temporary = /se muestra una sola vez\): (.+)$/m.exec(output)?.[1]?.trim();
  if (!temporary) throw new Error('reset-password no entregó una contraseña temporal.');
  return temporary;
}

/** Contraseña temporal nueva para cualquier usuario del seed (el vendedor no usa 2FA). */
export function resetPassword(username: string): string {
  const output = cli('reset-password', username);
  const temporary = /se muestra una sola vez\): (.+)$/m.exec(output)?.[1]?.trim();
  if (!temporary) throw new Error('reset-password no entregó una contraseña temporal.');
  return temporary;
}
