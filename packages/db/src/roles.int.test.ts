import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Verifica el script de roles de infra/postgres/init contra la misma imagen que usa docker-compose.
const initScript = fileURLToPath(
  new URL('../../../infra/postgres/init/10-roles.sh', import.meta.url),
);
const ownerPassword = 'test_owner';
const rwPassword = 'test_rw';

describe('roles de base de datos (infra/postgres/init)', () => {
  let container: StartedPostgreSqlContainer;

  const connect = async (user: string, password: string) => {
    const client = new pg.Client({
      host: container.getHost(),
      port: container.getPort(),
      database: container.getDatabase(),
      user,
      password,
    });
    await client.connect();
    return client;
  };

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:17-alpine')
      .withDatabase('sisrep')
      .withEnvironment({ APP_OWNER_PASSWORD: ownerPassword, APP_RW_PASSWORD: rwPassword })
      .withCopyFilesToContainer([
        { source: initScript, target: '/docker-entrypoint-initdb.d/10-roles.sh', mode: 0o755 },
      ])
      .start();
  });

  afterAll(async () => {
    await container?.stop();
  });

  it('la base pertenece a app_owner', async () => {
    const client = await connect('app_owner', ownerPassword);
    try {
      const { rows } = await client.query<{ owner: string }>(
        'select pg_get_userbyid(datdba) as owner from pg_database where datname = current_database()',
      );
      expect(rows[0]?.owner).toBe('app_owner');
    } finally {
      await client.end();
    }
  });

  it('app_owner puede crear las extensiones que necesitan las migraciones', async () => {
    const client = await connect('app_owner', ownerPassword);
    try {
      await client.query('create extension if not exists pg_trgm');
      await client.query('create extension if not exists unaccent');
      await client.query('create extension if not exists pgcrypto');
      const { rows } = await client.query<{ extname: string }>(
        "select extname from pg_extension where extname in ('pg_trgm', 'unaccent', 'pgcrypto') order by 1",
      );
      expect(rows.map((r) => r.extname)).toEqual(['pg_trgm', 'pgcrypto', 'unaccent']);
    } finally {
      await client.end();
    }
  });

  it('app_rw se conecta pero no puede crear objetos en el esquema public', async () => {
    const client = await connect('app_rw', rwPassword);
    try {
      await expect(client.query('create table intruso (id int)')).rejects.toThrow(
        /permission denied/,
      );
    } finally {
      await client.end();
    }
  });
});
