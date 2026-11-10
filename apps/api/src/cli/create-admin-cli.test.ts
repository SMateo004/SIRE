import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { runCreateAdmin } from './create-admin-cli.js';

// La contraseña de la URL y la temporal se generan en cada corrida.
const secret = randomBytes(12).toString('hex');
const temporary = randomBytes(12).toString('hex');
const urlTo = (authority: string) => `postgres://app_rw:${secret}@${authority}/sisrep`;

const ARGS = ['--org', 'Tienda', '--username', 'dueno', '--full-name', 'Dueño'];

function harness(databaseUrl: string) {
  const events: string[] = [];
  const out: string[] = [];
  const errors: string[] = [];
  const connect = vi.fn(() => {
    events.push('connect');
    return { db: {} as never, pool: { end: () => Promise.resolve() } };
  });
  const bootstrap = vi.fn(() => {
    events.push('bootstrap');
    return Promise.resolve({
      organizationId: 'org-1',
      userId: 'id-1',
      temporaryPassword: temporary,
      expiresAt: new Date('2026-11-13T00:00:00Z'),
      branchCodes: ['CEN'],
    });
  });
  const run = (args: string[]) =>
    runCreateAdmin(
      args,
      { DATABASE_URL: databaseUrl, NODE_ENV: 'test' },
      {
        connect,
        bootstrap,
        write: (text) => {
          events.push('write');
          out.push(text);
        },
        writeError: (text) => errors.push(text),
      },
    );
  return { run, events, out, errors, connect, bootstrap };
}

describe('runCreateAdmin: destino', () => {
  it('con un host local imprime host y base antes de conectar', async () => {
    const h = harness(urlTo('127.0.0.1:5432'));
    expect(await h.run(ARGS)).toBe(0);
    expect(h.out[0]).toContain('127.0.0.1');
    expect(h.out[0]).toContain('sisrep');
    expect(h.events.slice(0, 3)).toEqual(['write', 'connect', 'bootstrap']);
  });

  it('con un host remoto sin --confirm-host imprime el destino y no conecta', async () => {
    const h = harness(urlTo('db.example.com:5432'));
    expect(await h.run(ARGS)).toBe(1);
    expect(h.out.join()).toContain('db.example.com');
    expect(h.errors.join()).toContain('--confirm-host');
    expect(h.connect).not.toHaveBeenCalled();
    expect(h.bootstrap).not.toHaveBeenCalled();
  });

  it('un nombre de servicio de Docker cuenta como no local', async () => {
    const h = harness(urlTo('db:5432'));
    expect(await h.run(ARGS)).toBe(1);
    expect(h.connect).not.toHaveBeenCalled();
  });

  it('con un host remoto y --confirm-host imprime el destino antes de escribir', async () => {
    const h = harness(urlTo('db.example.com:5432'));
    expect(await h.run([...ARGS, '--confirm-host'])).toBe(0);
    expect(h.out[0]).toContain('db.example.com');
    expect(h.events.slice(0, 3)).toEqual(['write', 'connect', 'bootstrap']);
  });

  it('la contraseña de la base no aparece en ninguna salida', async () => {
    const h = harness(urlTo('db.example.com:5432'));
    await h.run(ARGS);
    expect([...h.out, ...h.errors].join()).not.toContain(secret);
  });
});
