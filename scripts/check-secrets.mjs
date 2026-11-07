// Uso:
//   pnpm check:secrets          gitleaks sobre el árbol: archivos versionados y nuevos no ignorados.
//   node scripts/check-secrets.mjs --push   (lo llama el hook pre-push) además, los commits que se
//                                           van a empujar, leídos de la entrada estándar de git.
//
// Usa la misma imagen y versión de gitleaks que CI (.github/workflows/ci.yml). Con GITLEAKS_BIN se
// usa en cambio un binario local de gitleaks. Los archivos ignorados (.env, *.pem…) no se revisan:
// nunca llegan al repositorio, y ahí viven las llaves reales de desarrollo.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const IMAGE = 'zricethezav/gitleaks:v8.30.1';
const ZERO = /^0+$/;

function git(args, cwd = process.cwd()) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr}`);
  return res.stdout;
}
const root = git(['rev-parse', '--show-toplevel']).trim();

// Corre gitleaks con la ruta montada en /scan (Docker) o directo (GITLEAKS_BIN).
function gitleaks(args, path) {
  const bin = process.env.GITLEAKS_BIN;
  const common = ['--redact', '--verbose', '--no-banner', '--exit-code', '1'];
  const res = bin
    ? spawnSync(bin, [...args.map((a) => (a === '/scan' ? path : a)), ...common], {
        stdio: 'inherit',
      })
    : spawnSync('docker', ['run', '--rm', '-v', `${path}:/scan`, IMAGE, ...args, ...common], {
        stdio: 'inherit',
      });
  if (res.error || res.status === null) {
    console.error(
      'check:secrets: no se pudo ejecutar gitleaks (¿Docker está corriendo? o define GITLEAKS_BIN).',
    );
    return false;
  }
  return res.status === 0;
}

function scanTree() {
  const files = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], root)
    .split('\0')
    .filter(Boolean);
  const copy = mkdtempSync(join(tmpdir(), 'sisrep-secrets-'));
  try {
    for (const file of files) {
      try {
        cpSync(join(root, file), join(copy, file), { recursive: false });
      } catch (error) {
        // Un archivo versionado pero borrado en el árbol no tiene nada que revisar.
        if (error.code !== 'ENOENT') throw error;
      }
    }
    console.log(`check:secrets: ${files.length} archivos del árbol.`);
    return gitleaks(['dir', '/scan'], copy);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

// Entrada de pre-push: "<ref local> <sha local> <ref remota> <sha remoto>" por línea.
function scanPushedCommits() {
  const lines = readFileSync(0, 'utf8').split('\n').filter(Boolean);
  let ok = true;
  for (const line of lines) {
    const [, localSha, , remoteSha] = line.split(' ');
    if (!localSha || ZERO.test(localSha)) continue; // borrado de una rama remota
    const range = ZERO.test(remoteSha ?? '0')
      ? `${localSha} --not --remotes` // rama nueva: lo que ningún remoto tiene todavía
      : `${remoteSha}..${localSha}`;
    console.log(`check:secrets: commits ${range}`);
    ok = gitleaks(['git', '/scan', `--log-opts=${range}`], root) && ok;
  }
  return ok;
}

const push = process.argv.includes('--push');
const ok = (push ? scanPushedCommits() : true) && scanTree();
if (!ok) {
  console.error('check:secrets: gitleaks encontró posibles secretos (o no pudo correr).');
  process.exit(1);
}
