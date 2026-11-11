import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { runMigrateCli } from './migrate-cli.js';

// No necesita contenedor; lleva .int porque este paquete solo corre esos archivos.
// La contraseña de la URL se genera en cada corrida.
const secret = randomBytes(12).toString('hex');
const urlTo = (authority: string) => `postgres://app_owner:${secret}@${authority}/sisrep`;

function harness(env: NodeJS.ProcessEnv) {
  const events: string[] = [];
  const out: string[] = [];
  const errors: string[] = [];
  const migrate = vi.fn(() => {
    events.push('migrate');
    return Promise.resolve();
  });
  const run = (args: string[]) =>
    runMigrateCli(args, env, {
      migrate,
      write: (text) => {
        events.push('write');
        out.push(text);
      },
      writeError: (text) => errors.push(text),
    });
  return { run, events, out, errors, migrate };
}

const remote = { MIGRATION_DATABASE_URL: urlTo('db.example.com:5432'), NODE_ENV: 'production' };

describe('runMigrateCli: destino', () => {
  it('con un host local imprime host y base antes de migrar', async () => {
    const h = harness({ MIGRATION_DATABASE_URL: urlTo('127.0.0.1:5432'), NODE_ENV: 'production' });
    expect(await h.run([])).toBe(0);
    expect(h.out[0]).toContain('127.0.0.1');
    expect(h.out[0]).toContain('sisrep');
    expect(h.events.slice(0, 2)).toEqual(['write', 'migrate']);
  });

  it('sin URL en desarrollo usa localhost y no pide confirmación', async () => {
    const h = harness({ NODE_ENV: 'development' });
    expect(await h.run([])).toBe(0);
    expect(h.out[0]).toContain('localhost');
    expect(h.migrate).toHaveBeenCalledTimes(1);
  });

  it('con un host remoto sin --confirm-host imprime el destino y no migra', async () => {
    const h = harness(remote);
    expect(await h.run([])).toBe(1);
    expect(h.out.join()).toContain('db.example.com');
    expect(h.errors.join()).toContain('--confirm-host');
    expect(h.migrate).not.toHaveBeenCalled();
  });

  it('un nombre de servicio de Docker cuenta como no local', async () => {
    const h = harness({ MIGRATION_DATABASE_URL: urlTo('db:5432'), NODE_ENV: 'development' });
    expect(await h.run([])).toBe(1);
    expect(h.migrate).not.toHaveBeenCalled();
  });

  it('con un host remoto y --confirm-host imprime el destino antes de migrar', async () => {
    const h = harness(remote);
    expect(await h.run(['--confirm-host'])).toBe(0);
    expect(h.out[0]).toContain('db.example.com');
    expect(h.events.slice(0, 2)).toEqual(['write', 'migrate']);
  });

  it('la contraseña de la base no aparece en ninguna salida', async () => {
    const h = harness(remote);
    await h.run([]);
    expect([...h.out, ...h.errors].join()).not.toContain(secret);
  });
});
