import { randomBytes } from 'node:crypto';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapRoles } from './bootstrap.js';
import { roleDatabaseUrl } from './database-target.js';
import { ownerConnectionString, runMigrations } from './migrate.js';

// PD-18: una base administrada (Render) da un solo usuario, que no es superusuario. Aquí se simula:
// `cliente_admin` puede crear roles y es dueño de su base, nada más. El bootstrap crea app_owner y
// app_rw, y las migraciones corren con la URL del administrador pasando a app_owner.

const secret = () => randomBytes(12).toString('base64url');

describe('bootstrap de roles en una base administrada', () => {
  let container: StartedPostgreSqlContainer;
  let adminUrl: string;
  const rwPassword = secret();

  const query = async <T extends pg.QueryResultRow>(
    url: string,
    text: string,
    values: unknown[] = [],
  ) => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      return (await client.query<T>(text, values)).rows;
    } finally {
      await client.end();
    }
  };

  beforeAll(async () => {
    // Un PostgreSQL sin preparar: el de startTestDatabase ya trae app_owner y app_rw creados por el
    // superusuario, y entonces cliente_admin no podría modificarlos.
    container = await new PostgreSqlContainer('postgres:17-alpine').start();
    const superuser = container.getConnectionUri();
    const adminPassword = secret();
    await query(
      superuser,
      `create role cliente_admin login createrole password '${adminPassword}'`,
    );
    await query(superuser, 'create database cliente owner cliente_admin');
    const url = new URL(superuser);
    url.username = 'cliente_admin';
    url.password = adminPassword;
    url.pathname = '/cliente';
    adminUrl = url.toString();
  });

  afterAll(async () => {
    await container?.stop();
  });

  it('crea los roles, deja la base y el esquema a app_owner, y migra como app_owner', async () => {
    const report = await bootstrapRoles(adminUrl, { appRwPassword: rwPassword });
    expect(report).toEqual({
      admin: 'cliente_admin',
      database: 'cliente',
      createdRoles: ['app_owner', 'app_rw'],
      appOwnerLogin: false,
    });

    // El administrador no tiene CREATEDB: no puede cambiar el dueño de la base, así que app_owner
    // recibe CREATE en ella (para las extensiones) y queda como dueño del esquema.
    expect(
      await query(
        adminUrl,
        `select has_database_privilege('app_owner', current_database(), 'CREATE') as can_create,
                (select nspowner::regrole::text from pg_namespace where nspname = 'public') as schema_owner`,
      ),
    ).toEqual([{ can_create: true, schema_owner: 'app_owner' }]);

    await runMigrations(ownerConnectionString({ DATABASE_ADMIN_URL: adminUrl }));
    const owners = await query<{ owner: string; n: string }>(
      adminUrl,
      `select tableowner as owner, count(*)::text as n from pg_tables
       where schemaname = 'public' group by 1`,
    );
    expect(owners.map((row) => row.owner)).toEqual(['app_owner']);
    expect(Number(owners[0]!.n)).toBeGreaterThan(30);

    // app_rw lee y escribe datos, pero no crea objetos.
    const rw = roleDatabaseUrl(adminUrl, 'app_rw', rwPassword);
    expect(await query(rw, 'select count(*)::int as n from organization')).toEqual([{ n: 0 }]);
    await expect(query(rw, 'create table intruso (id int)')).rejects.toThrow(/permission denied/);
  });

  it('una segunda corrida no crea nada y cambia la contraseña de app_rw', async () => {
    const next = secret();
    expect(await bootstrapRoles(adminUrl, { appRwPassword: next })).toMatchObject({
      createdRoles: [],
    });
    await expect(
      query(roleDatabaseUrl(adminUrl, 'app_rw', rwPassword), 'select 1'),
    ).rejects.toThrow(/password authentication failed/);
    expect(await query(roleDatabaseUrl(adminUrl, 'app_rw', next), 'select 1 as ok')).toEqual([
      { ok: 1 },
    ]);
    // Las migraciones ya aplicadas no se repiten.
    await runMigrations(ownerConnectionString({ DATABASE_ADMIN_URL: adminUrl }));
  });

  it('con APP_OWNER_PASSWORD, app_owner puede entrar directo (desarrollo sin Docker)', async () => {
    const ownerPassword = secret();
    expect(
      await bootstrapRoles(adminUrl, {
        appRwPassword: rwPassword,
        appOwnerPassword: ownerPassword,
      }),
    ).toMatchObject({ appOwnerLogin: true });
    expect(
      await query(
        roleDatabaseUrl(adminUrl, 'app_owner', ownerPassword),
        'select current_user as u',
      ),
    ).toEqual([{ u: 'app_owner' }]);
  });
});
