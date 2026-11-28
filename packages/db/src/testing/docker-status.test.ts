import { describe, expect, it } from 'vitest';
import { dockerForTests, skippedSuitesMessage } from './docker-status.js';

// Las suites de Testcontainers se omiten, sin fallar, cuando no hay Docker. La decisión no toca
// Docker: en Windows, abrir su tubería ya es conectarse a él.
describe('¿hay Docker para los tests?', () => {
  const none = () => false;

  it('SISREP_DOCKER manda: on lo exige, off lo omite', () => {
    expect(dockerForTests({ SISREP_DOCKER: 'on' }, 'win32', none)).toMatchObject({
      available: true,
    });
    expect(
      dockerForTests(
        { SISREP_DOCKER: 'off', CI: 'true', DOCKER_HOST: 'tcp://x:2375' },
        'linux',
        () => true,
      ),
    ).toMatchObject({ available: false, reason: 'SISREP_DOCKER=off' });
  });

  it('en el CI y con DOCKER_HOST, sí', () => {
    expect(dockerForTests({ CI: 'true' }, 'linux', none).available).toBe(true);
    expect(
      dockerForTests({ DOCKER_HOST: 'unix:///run/user/1000/docker.sock' }, 'win32', none).available,
    ).toBe(true);
  });

  it('en Linux o Mac, si existe el socket de Docker', () => {
    const only = (path: string) => (p: string) => p === path;
    expect(dockerForTests({}, 'linux', only('/var/run/docker.sock')).available).toBe(true);
    expect(
      dockerForTests({ HOME: '/Users/x' }, 'darwin', only('/Users/x/.docker/run/docker.sock'))
        .available,
    ).toBe(true);
    expect(dockerForTests({}, 'linux', none)).toMatchObject({ available: false });
  });

  it('en Windows, sin SISREP_DOCKER=on, no: no se abre la tubería de Docker', () => {
    const probed: string[] = [];
    const result = dockerForTests({}, 'win32', (p) => {
      probed.push(p);
      return true;
    });
    expect(result.available).toBe(false);
    expect(probed).toEqual([]);
  });

  it('el mensaje dice qué se omite, por qué y cómo correrlo', () => {
    const message = skippedSuitesMessage('integración de la API', {
      available: false,
      reason: 'Windows sin SISREP_DOCKER=on',
    });
    expect(message).toContain('integración de la API');
    expect(message).toContain('Testcontainers');
    expect(message).toContain('Windows sin SISREP_DOCKER=on');
    expect(message).toContain('SISREP_DOCKER=on');
  });
});
