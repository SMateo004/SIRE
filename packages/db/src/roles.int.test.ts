import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDatabase, type TestDatabase } from './testing/postgres.js';

describe('roles de base de datos (infra/postgres/init)', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await startTestDatabase();
  });

  afterAll(async () => {
    await db?.container.stop();
  });

  it('la base pertenece a app_owner', async () => {
    const client = await db.connect('app_owner');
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
    const client = await db.connect('app_owner');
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
    const client = await db.connect('app_rw');
    try {
      await expect(client.query('create table intruso (id int)')).rejects.toThrow(
        /permission denied/,
      );
    } finally {
      await client.end();
    }
  });
});
