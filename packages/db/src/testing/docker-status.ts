import { existsSync } from 'node:fs';

// ¿Pueden correr las suites que levantan PostgreSQL con Testcontainers? Se decide sin tocar Docker
// (en Windows, abrir su tubería ya es conectarse a él), y si no hay, las suites se omiten con un
// mensaje en vez de fallar (README, «Desarrollo sin Docker»).
//
// - SISREP_DOCKER=on las exige; SISREP_DOCKER=off las omite.
// - En el CI (CI=true) y con DOCKER_HOST, sí.
// - En Linux o Mac, si existe el socket de Docker.
// - En Windows, solo con SISREP_DOCKER=on.

export interface DockerStatus {
  available: boolean;
  reason: string;
}

export function dockerForTests(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
  exists: (path: string) => boolean = existsSync,
): DockerStatus {
  if (env['SISREP_DOCKER'] === 'off') return { available: false, reason: 'SISREP_DOCKER=off' };
  if (env['SISREP_DOCKER'] === 'on') return { available: true, reason: 'SISREP_DOCKER=on' };
  if (env['CI'] === 'true') return { available: true, reason: 'CI' };
  if (env['DOCKER_HOST']) return { available: true, reason: 'DOCKER_HOST' };
  if (platform === 'win32') return { available: false, reason: 'Windows sin SISREP_DOCKER=on' };
  const sockets = ['/var/run/docker.sock', `${env['HOME'] ?? ''}/.docker/run/docker.sock`];
  const socket = sockets.find((path) => exists(path));
  return socket
    ? { available: true, reason: socket }
    : { available: false, reason: 'no se encontró el socket de Docker' };
}

export function skippedSuitesMessage(what: string, status: DockerStatus): string {
  return [
    `Se omiten las pruebas de ${what}: levantan PostgreSQL con Testcontainers y no hay Docker (${status.reason}).`,
    'No es una falla: corren en el CI. Para correrlas aquí, con Docker andando: SISREP_DOCKER=on.',
  ].join('\n');
}
