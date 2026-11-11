import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { databaseTarget } from '@sisrep/db';
import { runCreateUser } from './create-user-cli.js';

// La contraseña de la URL y la temporal se generan en cada corrida.
const secret = randomBytes(12).toString('hex');
const temporary = randomBytes(12).toString('hex');
const urlTo = (authority: string, suffix = '/sisrep') =>
  `postgres://app_rw:${secret}@${authority}${suffix}`;

const ARGS = [
  '--username',
  'nuevo',
  '--full-name',
  'Nuevo',
  '--role',
  'Vendedor',
  '--branch',
  'SC1',
];

function harness(databaseUrl: string) {
  const events: string[] = [];
  const out: string[] = [];
  const errors: string[] = [];
  const connect = vi.fn(() => {
    events.push('connect');
    return { db: {} as never, pool: { end: () => Promise.resolve() } };
  });
  const create = vi.fn(() => {
    events.push('create');
    return Promise.resolve({
      userId: 'id-1',
      temporaryPassword: temporary,
      expiresAt: new Date('2026-11-13T00:00:00Z'),
    });
  });
  const run = (args: string[]) =>
    runCreateUser(
      args,
      { DATABASE_URL: databaseUrl, NODE_ENV: 'test' },
      {
        connect,
        create,
        write: (text) => {
          events.push('write');
          out.push(text);
        },
        writeError: (text) => errors.push(text),
      },
    );
  return { run, events, out, errors, connect, create };
}

describe('databaseTarget', () => {
  it.each([
    ['localhost:5432', 'localhost'],
    ['LOCALHOST:5432', 'localhost'],
    ['127.0.0.1:5432', '127.0.0.1'],
    ['[::1]:5432', '::1'],
  ])('%s es local', (authority, host) => {
    expect(databaseTarget(urlTo(authority))).toEqual({ host, database: 'sisrep', isLocal: true });
  });

  it.each([
    ['db.example.com:5432', 'db.example.com'],
    ['10.0.0.5:5432', '10.0.0.5'],
    ['127.0.0.2:5432', '127.0.0.2'],
    ['localhost.example.com:5432', 'localhost.example.com'],
  ])('%s no es local', (authority, host) => {
    expect(databaseTarget(urlTo(authority))).toEqual({ host, database: 'sisrep', isLocal: false });
  });

  it('?host= reemplaza al host de la URL, igual que en pg', () => {
    expect(databaseTarget(urlTo('localhost:5432', '/sisrep?host=db.example.com'))).toEqual({
      host: 'db.example.com',
      database: 'sisrep',
      isLocal: false,
    });
  });

  it('?database= no cambia la base: pg la toma de la ruta', () => {
    expect(databaseTarget(urlTo('localhost:5432', '/sisrep?database=otra')).database).toBe(
      'sisrep',
    );
  });

  it('sin host no se da por local: pg usaría PGHOST', () => {
    expect(databaseTarget('postgres:///sisrep')).toEqual({
      host: '(sin host)',
      database: 'sisrep',
      isLocal: false,
    });
  });

  it('una ruta de socket no se da por local', () => {
    expect(databaseTarget(urlTo('localhost', '/sisrep?host=/var/run/pg')).isLocal).toBe(false);
  });
});

describe('runCreateUser: destino', () => {
  it('con un host local imprime host y base antes de conectar, sin --confirm', async () => {
    const h = harness(urlTo('127.0.0.1:5432'));
    expect(await h.run(ARGS)).toBe(0);
    expect(h.out[0]).toContain('127.0.0.1');
    expect(h.out[0]).toContain('sisrep');
    expect(h.events.slice(0, 3)).toEqual(['write', 'connect', 'create']);
  });

  it('con un host remoto sin --confirm-host imprime el destino y no conecta', async () => {
    const h = harness(urlTo('db.example.com:5432'));
    expect(await h.run(ARGS)).toBe(1);
    expect(h.out.join()).toContain('db.example.com');
    expect(h.errors.join()).toContain('--confirm-host');
    expect(h.connect).not.toHaveBeenCalled();
    expect(h.create).not.toHaveBeenCalled();
  });

  it('--confirm no sirve para un host remoto', async () => {
    const h = harness(urlTo('db.example.com:5432'));
    expect(await h.run([...ARGS, '--confirm'])).toBe(1);
    expect(h.errors.join()).toContain('--confirm-host');
    expect(h.connect).not.toHaveBeenCalled();
  });

  it('con un host remoto y --confirm-host imprime el destino antes de escribir', async () => {
    const h = harness(urlTo('db.example.com:5432'));
    expect(await h.run([...ARGS, '--confirm-host'])).toBe(0);
    expect(h.out[0]).toContain('db.example.com');
    expect(h.events.slice(0, 3)).toEqual(['write', 'connect', 'create']);
  });

  it('--confirm-host no sirve como --confirm del rol ADMIN', async () => {
    const h = harness(urlTo('db.example.com:5432'));
    await h.run([...ARGS, '--confirm-host']);
    expect(h.create).toHaveBeenCalledWith({}, expect.objectContaining({ confirm: false }));
  });

  it('la contraseña de la base no aparece en ninguna salida', async () => {
    const remote = harness(urlTo('db.example.com:5432'));
    await remote.run(ARGS);
    const local = harness(urlTo('localhost:5432'));
    await local.run(ARGS);
    expect([...remote.out, ...remote.errors, ...local.out, ...local.errors].join()).not.toContain(
      secret,
    );
  });

  it('no cambia --confirm para el rol ADMIN: llega a createUser tal cual', async () => {
    const sin = harness(urlTo('localhost:5432'));
    await sin.run(ARGS);
    expect(sin.create).toHaveBeenCalledWith({}, expect.objectContaining({ confirm: false }));
    const con = harness(urlTo('localhost:5432'));
    await con.run([...ARGS, '--confirm']);
    expect(con.create).toHaveBeenCalledWith({}, expect.objectContaining({ confirm: true }));
  });
});
