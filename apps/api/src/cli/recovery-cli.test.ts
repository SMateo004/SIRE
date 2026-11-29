import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { runResetMfa, runResetPassword, runUnlockUser } from './recovery-cli.js';

// La contraseña de la URL y la temporal se generan en cada corrida.
const secret = randomBytes(12).toString('hex');
const temporary = randomBytes(12).toString('hex');
const urlTo = (authority: string) => `postgres://app_rw:${secret}@${authority}/sisrep`;

const COMMANDS = [
  ['unlock-user', runUnlockUser, { userId: 'id-1', previousFailures: 3 }],
  [
    'reset-password',
    runResetPassword,
    { userId: 'id-1', temporaryPassword: temporary, expiresAt: new Date('2026-11-13T00:00:00Z') },
  ],
  ['reset-mfa', runResetMfa, { userId: 'id-1' }],
] as const;

type Runner = (
  argv: string[],
  env: NodeJS.ProcessEnv,
  deps: {
    connect: () => { db: never; pool: { end(): Promise<void> } };
    run: (db: unknown, input: unknown) => Promise<unknown>;
    write: (text: string) => void;
    writeError: (text: string) => void;
  },
) => Promise<number>;

function harness(runner: Runner, result: unknown, databaseUrl: string) {
  const events: string[] = [];
  const out: string[] = [];
  const errors: string[] = [];
  const connect = vi.fn(() => {
    events.push('connect');
    return { db: {} as never, pool: { end: () => Promise.resolve() } };
  });
  const run = vi.fn(() => {
    events.push('run');
    return Promise.resolve(result);
  });
  const call = (args: string[]) =>
    runner(
      args,
      { DATABASE_URL: databaseUrl, NODE_ENV: 'test' },
      {
        connect,
        run,
        write: (text) => {
          events.push('write');
          out.push(text);
        },
        writeError: (text) => errors.push(text),
      },
    );
  return { call, events, out, errors, connect, run };
}

describe.each(COMMANDS)('%s: destino', (_name, runner, result) => {
  const make = (url: string) => harness(runner as unknown as Runner, result, url);
  const ARGS = ['--username', 'dueno'];

  it('con un host local imprime host y base antes de conectar', async () => {
    const h = make(urlTo('127.0.0.1:5432'));
    expect(await h.call(ARGS)).toBe(0);
    expect(h.out[0]).toBe('Destino: host 127.0.0.1, base sisrep.\n');
    expect(h.events.slice(0, 3)).toEqual(['write', 'connect', 'run']);
  });

  it('con un host remoto sin --confirm-host imprime el destino y no conecta', async () => {
    const h = make(urlTo('db.example.com:5432'));
    expect(await h.call(ARGS)).toBe(1);
    expect(h.out).toEqual(['Destino: host db.example.com, base sisrep.\n']);
    expect(h.errors.join()).toContain('--confirm-host');
    expect(h.connect).not.toHaveBeenCalled();
    expect(h.run).not.toHaveBeenCalled();
  });

  it('un nombre de servicio de Docker cuenta como no local', async () => {
    const h = make(urlTo('db:5432'));
    expect(await h.call(ARGS)).toBe(1);
    expect(h.connect).not.toHaveBeenCalled();
  });

  it('con un host remoto y --confirm-host imprime el destino antes de escribir', async () => {
    const h = make(urlTo('db.example.com:5432'));
    expect(await h.call([...ARGS, '--confirm-host'])).toBe(0);
    expect(h.out[0]).toBe('Destino: host db.example.com, base sisrep.\n');
    expect(h.events.slice(0, 3)).toEqual(['write', 'connect', 'run']);
  });

  it('conserva --username y --org', async () => {
    const h = make(urlTo('localhost:5432'));
    expect(await h.call(['--', '--username', 'dueno', '--org', 'tienda'])).toBe(0);
    expect(h.run).toHaveBeenCalledWith({}, { username: 'dueno', organization: 'tienda' });
  });

  it('sin --username falla antes de mirar la base', async () => {
    const h = make(urlTo('db.example.com:5432'));
    expect(await h.call([])).toBe(1);
    expect(h.errors.join()).toContain('Falta --username.');
    expect(h.out).toEqual([]);
    expect(h.connect).not.toHaveBeenCalled();
  });

  it('la contraseña de la base no aparece en ninguna salida', async () => {
    const remote = make(urlTo('db.example.com:5432'));
    await remote.call(ARGS);
    const local = make(urlTo('localhost:5432'));
    await local.call(ARGS);
    expect([...remote.out, ...remote.errors, ...local.out, ...local.errors].join()).not.toContain(
      secret,
    );
  });
});
