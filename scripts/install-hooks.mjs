// Lo corre `pnpm install` (script prepare): apunta los hooks de git a .githooks, donde está el
// pre-push que corre gitleaks. Fuera de un repositorio (imagen Docker, tarball) no hace nada.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

if (existsSync('.git') && !process.env.CI) {
  const res = spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'inherit' });
  if (res.status !== 0) console.warn('No se pudo configurar core.hooksPath; los hooks no corren.');
}
