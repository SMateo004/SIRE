import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// La misma versión que CI (.github/workflows/ci.yml).
export const GITLEAKS_VERSION = '8.30.1';
export const GITLEAKS_IMAGE = `zricethezav/gitleaks:v${GITLEAKS_VERSION}`;

// Binario que instala pnpm setup:gitleaks; .tools/ no se versiona.
export function localGitleaksPath() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const file = process.platform === 'win32' ? 'gitleaks.exe' : 'gitleaks';
  return join(root, '.tools', `gitleaks-${GITLEAKS_VERSION}`, file);
}
