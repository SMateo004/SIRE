import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';

// PostgreSQL local, sin Docker: con DATABASE_URL (una cuenta con CREATEDB y CREATEROLE en un
// PostgreSQL de esta máquina) cada startTestDatabase crea una base temporal propia, con los mismos
// roles y permisos que infra/postgres/init/10-roles.sh, y stop() la borra. Los tests no cambian:
// siguen pidiendo url('app_owner') / url('app_rw') y llamando a container.stop().
//
// - Solo acepta un servidor local (localhost, 127.0.0.1, ::1) y nunca con NODE_ENV=production.
// - app_owner y app_rw son roles del clúster. Si no existen, se crean con una contraseña derivada de
//   DATABASE_URL (o SISREP_TEST_ROLE_PASSWORD si está definida); si existen, no se tocan.
// - Bases que quedaran de una corrida cortada: empiezan con sisrep_test_ (ver docs).

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
export const LOCAL_TEST_DB_PREFIX = 'sisrep_test_';

/**
 * Suites que no corren contra un servidor compartido: crean roles globales, esperan que app_owner y
 * app_rw no existan y cambian la contraseña de app_rw (los demás tests locales dejarían de entrar).
 * Necesitan un clúster propio, el contenedor de CI. Con DATABASE_URL se omiten con un aviso.
 */
export const LOCAL_EXCLUDED = ['src/bootstrap.int.test.ts'];

export type LocalRole = 'app_owner' | 'app_rw';

export interface LocalTestDatabase {
  stop(): Promise<void>;
  url(role: LocalRole): string;
}

export function localAdminUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env['DATABASE_URL'];
  if (!raw) return null;
  const parsed = new URL(raw);
  if (!LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `DATABASE_URL apunta a ${parsed.hostname}: las bases de prueba solo se crean en un PostgreSQL local.`,
    );
  }
  if (env['NODE_ENV'] === 'production') {
    throw new Error('Las bases de prueba no se crean con NODE_ENV=production.');
  }
  return raw;
}

/**
 * Contraseña de app_owner y app_rw en el PostgreSQL local: la misma para los tests y para la demo
 * (scripts/demo.mjs), así uno no deja al otro sin poder entrar.
 */
export function localRolePassword(adminUrl: string, env: NodeJS.ProcessEnv = process.env): string {
  return (
    env['SISREP_TEST_ROLE_PASSWORD'] ??
    createHash('sha256').update(`sisrep-test-roles:${adminUrl}`).digest('hex')
  );
}

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;
const literal = (text: string) => `'${text.replace(/'/g, "''")}'`;

export async function createLocalTestDatabase(
  adminUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<LocalTestDatabase> {
  const password = localRolePassword(adminUrl, env);
  const name = `${LOCAL_TEST_DB_PREFIX}${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    for (const role of ['app_owner', 'app_rw'] as const) {
      const { rowCount } = await admin.query('select 1 from pg_roles where rolname = $1', [role]);
      if (rowCount === 0) {
        try {
          await admin.query(`create role ${ident(role)} login password ${literal(password)}`);
        } catch (error) {
          // Otro archivo lo creó en paralelo.
          if ((error as { code?: string }).code !== '42710') throw error;
        }
      }
    }
    await admin.query(`create database ${ident(name)} owner app_owner`);
    await admin.query(`revoke all on database ${ident(name)} from public`);
    await admin.query(`grant connect on database ${ident(name)} to app_rw`);
    // Mensajes del servidor en inglés, como en el contenedor: los tests comparan el texto del error
    // ("permission denied") y un PostgreSQL de Windows en español responde "permiso denegado".
    await admin.query(`alter database ${ident(name)} set lc_messages = 'C'`);
  } finally {
    await admin.end();
  }

  // Dentro de la base nueva, lo mismo que 10-roles.sh hace en la del contenedor.
  const inDb = new URL(adminUrl);
  inDb.pathname = `/${name}`;
  const setup = new pg.Client({ connectionString: inDb.toString() });
  await setup.connect();
  try {
    await setup.query('alter schema public owner to app_owner');
    await setup.query('revoke create on schema public from public');
    await setup.query('grant usage on schema public to app_rw');
  } finally {
    await setup.end();
  }

  const base = new URL(adminUrl);
  const url = (role: LocalRole) => {
    const u = new URL(base.toString());
    u.username = role;
    u.password = password;
    u.pathname = `/${name}`;
    u.search = '';
    return u.toString();
  };

  return {
    url,
    async stop() {
      const drop = new pg.Client({ connectionString: adminUrl });
      await drop.connect();
      try {
        await drop.query(`drop database if exists ${ident(name)} with (force)`);
      } finally {
        await drop.end();
      }
    },
  };
}
