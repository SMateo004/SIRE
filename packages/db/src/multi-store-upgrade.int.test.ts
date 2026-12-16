import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from './index.js';
import { migrationsFolder, runMigrations } from './migrate.js';
import { startTestDatabase, type TestDatabase } from './testing/postgres.js';

// 0033 sobre una base con datos (migraciones 0000–0032): código de tienda para quien no lo tenía y
// números de documento que continúan por tienda.
const MIGRATIONS_BEFORE_MULTI_STORE = 33;

describe('migración 0033: varias tiendas', () => {
  let db: TestDatabase;
  let owner: pg.Client;
  let partial: string;
  const ids: Record<string, string> = {};

  const one = async (sql: string, params: unknown[] = []) =>
    (await owner.query<{ id: string }>(`${sql} returning id`, params)).rows[0]!.id;
  const store = async (key: string, name: string, slug: string | null) => {
    ids[key] = await one('insert into organization (name, slug) values ($1, $2)', [name, slug]);
    const org = ids[key];
    ids[`${key}.a`] = await one(
      "insert into branch (organization_id, code, name) values ($1, 'A', 'A')",
      [org],
    );
    ids[`${key}.b`] = await one(
      "insert into branch (organization_id, code, name) values ($1, 'B', 'B')",
      [org],
    );
    ids[`${key}.user`] = await one(
      `insert into app_user (organization_id, username, full_name, password_hash)
       values ($1, 'ana', 'Ana', $2)`,
      [org, randomBytes(32).toString('hex')],
    );
  };
  const transfer = async (client: pg.Client, key: string) => {
    const { rows } = await client.query<{ number: number }>(
      `insert into transfer (organization_id, origin_branch_id, destination_branch_id, requested_by)
       values ($1, $2, $3, $4) returning number`,
      [ids[key], ids[`${key}.a`], ids[`${key}.b`], ids[`${key}.user`]],
    );
    return rows[0]!.number;
  };

  beforeAll(async () => {
    db = await startTestDatabase();
    partial = mkdtempSync(join(tmpdir(), 'sisrep-mig-'));
    cpSync(migrationsFolder, partial, { recursive: true });
    const journalPath = join(partial, 'meta', '_journal.json');
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: unknown[] };
    journal.entries = journal.entries.slice(0, MIGRATIONS_BEFORE_MULTI_STORE);
    writeFileSync(journalPath, JSON.stringify(journal));
    const { db: ownerDb, pool } = createDatabase(db.url('app_owner'));
    try {
      await migrate(ownerDb, { migrationsFolder: partial });
    } finally {
      await pool.end();
    }
    owner = await db.connect('app_owner');
    await store('conSlug', 'Repuestos Uno', 'repuestos-uno');
    await store('sinSlug', 'Repuestos Ñandú  S.R.L.', null);
    await store('choca', 'Repuestos Uno', null);
    await store('corto', '汽车', null);
    await transfer(owner, 'conSlug');
    await transfer(owner, 'sinSlug');
    await transfer(owner, 'conSlug');
    await runMigrations(db.url('app_owner'));
  });

  afterAll(async () => {
    await owner?.end();
    await db?.container.stop();
    if (partial) rmSync(partial, { recursive: true, force: true });
  });

  it('da un código de tienda único y válido a las que no tenían, sin tocar las que sí', async () => {
    const { rows } = await owner.query<{ id: string; slug: string; status: string; t: string }>(
      'select id, slug, status, business_type as t from organization',
    );
    const bySlug = Object.fromEntries(rows.map((r) => [r.id, r.slug]));
    expect(bySlug[ids.conSlug!]).toBe('repuestos-uno');
    expect(bySlug[ids.sinSlug!]).toBe('repuestos-nandu-s-r-l');
    expect(bySlug[ids.choca!]).toMatch(/^repuestos-uno-[0-9a-f]{8}$/);
    expect(bySlug[ids.corto!]).toMatch(/^tienda-[0-9a-f]{8}$/);
    expect(rows.every((r) => r.status === 'ACTIVE' && r.t === 'AUTOPARTS')).toBe(true);
  });

  it('los números existentes no cambian y cada tienda continúa desde el suyo', async () => {
    // La secuencia anterior era una sola para todas: conSlug tenía 1 y 3, sinSlug 2.
    const before = await owner.query<{ organization_id: string; number: number }>(
      'select organization_id, number from transfer order by number',
    );
    expect(before.rows.map((r) => r.number)).toEqual([1, 2, 3]);
    const rw = await db.connect('app_rw');
    try {
      expect(await transfer(rw, 'conSlug')).toBe(4);
      expect(await transfer(rw, 'sinSlug')).toBe(3);
      expect(await transfer(rw, 'corto')).toBe(1);
      expect(await transfer(rw, 'corto')).toBe(2);
    } finally {
      await rw.end();
    }
  });

  it('un número que se deshace no se pierde y el que llega en el insert se ignora', async () => {
    const rw = await db.connect('app_rw');
    try {
      await rw.query('begin');
      expect(await transfer(rw, 'choca')).toBe(1);
      await rw.query('rollback');
      const { rows } = await rw.query<{ number: number }>(
        `insert into transfer (organization_id, number, origin_branch_id, destination_branch_id, requested_by)
         values ($1, 99, $2, $3, $4) returning number`,
        [ids.choca, ids['choca.a'], ids['choca.b'], ids['choca.user']],
      );
      expect(rows[0]!.number).toBe(1);
    } finally {
      await rw.end();
    }
  });

  it('app_rw no borra contadores ni toca la auditoría de plataforma', async () => {
    const rw = await db.connect('app_rw');
    try {
      await rw.query(
        `insert into platform_audit_event (action, entity_type, entity_id) values ('x', 'y', 'z')`,
      );
      await expect(rw.query('delete from platform_audit_event')).rejects.toThrow(/permission/);
      await expect(rw.query("update platform_audit_event set action = 'a'")).rejects.toThrow(
        /permission/,
      );
      await expect(rw.query('delete from document_counter')).rejects.toThrow(/permission/);
    } finally {
      await rw.end();
    }
  });
});
