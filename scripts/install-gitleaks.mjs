// pnpm setup:gitleaks: instala en .tools/ el binario oficial de gitleaks, la misma versión que CI, para
// que el hook pre-push no dependa de Docker. Se verifica contra el SHA-256 de la versión publicada:
// si no coincide, no se instala nada.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { GITLEAKS_VERSION, localGitleaksPath } from './gitleaks-path.mjs';

// De gitleaks_8.30.1_checksums.txt, la lista oficial de esa versión.
const ASSETS = {
  'win32-x64': [
    'windows_x64.zip',
    'd29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e',
  ],
  'win32-arm64': [
    'windows_arm64.zip',
    'b95f5e4f5c425cedca7ee203d9afd29597e692c4924a12ed42f970537c72cc0f',
  ],
  'linux-x64': [
    'linux_x64.tar.gz',
    '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb',
  ],
  'linux-arm64': [
    'linux_arm64.tar.gz',
    'e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080',
  ],
  'darwin-x64': [
    'darwin_x64.tar.gz',
    'dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709',
  ],
  'darwin-arm64': [
    'darwin_arm64.tar.gz',
    'b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5',
  ],
};

const target = localGitleaksPath();
if (existsSync(target)) {
  console.log(`setup:gitleaks: ya está instalado en ${target}`);
  process.exit(0);
}
const asset = ASSETS[`${process.platform}-${process.arch}`];
if (!asset) {
  console.error(`setup:gitleaks: sin binario para ${process.platform}-${process.arch}.`);
  process.exit(1);
}
const [suffix, sha256] = asset;
const name = `gitleaks_${GITLEAKS_VERSION}_${suffix}`;
const url = `https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/${name}`;

console.log(`setup:gitleaks: descargando ${url}`);
const response = await fetch(url);
if (!response.ok) {
  console.error(`setup:gitleaks: la descarga respondió ${response.status}.`);
  process.exit(1);
}
const body = Buffer.from(await response.arrayBuffer());
const actual = createHash('sha256').update(body).digest('hex');
if (actual !== sha256) {
  console.error(`setup:gitleaks: SHA-256 inesperado (${actual}); no se instala.`);
  process.exit(1);
}

const work = mkdtempSync(join(tmpdir(), 'sisrep-gitleaks-'));
try {
  const archive = join(work, name);
  writeFileSync(archive, body);
  mkdirSync(dirname(target), { recursive: true });
  // En Windows, el tar del sistema: es el que abre .zip, y el de Git Bash no.
  const tar =
    process.platform === 'win32' ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
  const res = spawnSync(tar, ['-xf', archive, '-C', dirname(target)], { stdio: 'inherit' });
  if (res.status !== 0 || !existsSync(target)) {
    console.error('setup:gitleaks: no se pudo extraer el binario.');
    process.exit(1);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(`setup:gitleaks: instalado en ${target}`);
