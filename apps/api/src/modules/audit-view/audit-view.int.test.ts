// Auditoría visible (OLEADA 3) contra la API real y PostgreSQL: filtros, paginación por cursor sin
// huecos ni repetidos, aislamiento por organización, permiso y, sobre todo, que el detalle nunca lleve
// costos, márgenes ni secretos aunque un evento guardado los trajera.
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { SC1, useIdorFixture } from '../../testing/idor-fixture.js';

const ORG = DEV_SEED.organization.id;

interface Event {
  id: string;
  occurredAt: string;
  action: string;
  category: string;
  entityType: string;
  entityId: string;
  actor: { id: string; username: string } | null;
  reason: string | null;
  before: unknown;
  after: unknown;
}
interface Page {
  items: Event[];
  nextCursor: string | null;
}

describe('auditoría visible al administrador', () => {
  const f = useIdorFixture();
  let admin: string;
  const url = (query = '') => `/api/v1/auditoria${query}`;
  const page = async (query = '', token = admin) => {
    const res = await f.get(url(query), token);
    expect(res.statusCode).toBe(200);
    return res.json<Page>();
  };
  const seed = (over: Record<string, unknown> = {}) =>
    f.q<{ id: string }>(
      `insert into audit_event (organization_id, occurred_at, category, action, entity_type, entity_id, actor_user_id, before, after, reason)
       values ($1, coalesce($2::timestamptz, now()), 'domain', coalesce($3, 'product.updated'), coalesce($4, 'product'),
               coalesce($5, 'p-1'), $6, $7::jsonb, $8::jsonb, $9) returning id`,
      [
        over['org'] ?? ORG,
        over['at'] ?? null,
        over['action'] ?? null,
        over['entityType'] ?? null,
        over['entityId'] ?? null,
        over['actor'] ?? null,
        over['before'] ? JSON.stringify(over['before']) : null,
        over['after'] ? JSON.stringify(over['after']) : null,
        over['reason'] ?? null,
      ],
    );

  it('prepara un administrador', async () => {
    admin = await f.adminToken();
  });

  it('solo con auditoria.ver: un vendedor recibe 403 en la lista y en las opciones', async () => {
    const seller = (await f.login((await f.createSeller()).username)).token;
    expect((await f.get(url(), seller)).statusCode).toBe(403);
    expect((await f.get(url('/options'), seller)).statusCode).toBe(403);
    expect((await f.get(url(), 'token-falso')).statusCode).toBe(401);
  });

  it('lista el más nuevo primero, con quién lo hizo, y filtra por acción, entidad, usuario y fechas', async () => {
    const adminId = (
      await f.q<{ id: string }>("select id from app_user where username = 'admin'")
    )[0]!.id;
    await seed({
      at: '2026-01-01T10:00:00Z',
      action: 'product.created',
      entityId: 'filtro-a',
      actor: adminId,
      reason: 'alta',
    });
    await seed({ at: '2026-01-02T10:00:00Z', action: 'product.updated', entityId: 'filtro-b' });
    await seed({
      at: '2026-01-03T10:00:00Z',
      action: 'product.updated',
      entityType: 'brand',
      entityId: 'filtro-c',
    });

    const byAction = await page('?action=product.updated&entityId=filtro-b');
    expect(byAction.items.map((e) => e.entityId)).toEqual(['filtro-b']);

    const byEntity = await page('?entityType=brand&entityId=filtro-c');
    expect(byEntity.items).toHaveLength(1);

    const byActor = await page(`?actorId=${adminId}&entityId=filtro-a`);
    expect(byActor.items[0]).toMatchObject({
      action: 'product.created',
      reason: 'alta',
      actor: { id: adminId, username: 'admin' },
    });

    const window = await page(
      '?entityId=filtro-a&from=2026-01-01T00:00:00Z&to=2026-01-01T12:00:00Z',
    );
    expect(window.items).toHaveLength(1);
    expect((await page('?entityId=filtro-a&from=2026-01-01T10:00:01Z')).items).toHaveLength(0);
    // «hasta» es exclusivo.
    expect((await page('?entityId=filtro-a&to=2026-01-01T10:00:00Z')).items).toHaveLength(0);

    const all = await page('?limit=200');
    const times = all.items.map((e) => Date.parse(e.occurredAt));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect((await f.get(url('?category=otra'), admin)).statusCode).toBe(422);
    expect((await f.get(url('?limite=3'), admin)).statusCode).toBe(422);
  });

  it('la paginación por cursor recorre todo sin huecos ni repetidos, incluso con la misma hora', async () => {
    const same = '2026-02-01T10:00:00Z';
    for (let i = 0; i < 7; i += 1)
      await seed({ at: same, entityType: 'cursor_prueba', entityId: `c-${i}` });
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res: Page = await page(
        `?entityType=cursor_prueba&limit=3${cursor ? `&cursor=${cursor}` : ''}`,
      );
      expect(res.items.length).toBeLessThanOrEqual(3);
      seen.push(...res.items.map((e) => e.entityId));
      cursor = res.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(7);
    expect(seen).toHaveLength(7);
    // Una página exacta no inventa una siguiente.
    expect((await page('?entityType=cursor_prueba&limit=7')).nextCursor).toBeNull();
    // Un cursor roto se dice, no se ignora.
    const bad = await f.get(url('?cursor=no-es-un-cursor'), admin);
    expect([bad.statusCode, bad.json<{ error: { code: string } }>().error.code]).toEqual([
      422,
      'INVALID_CURSOR',
    ]);
  });

  it('no mezcla organizaciones', async () => {
    await seed({ org: f.otherOrgId, entityType: 'otra_org', entityId: 'ajeno-1' });
    expect((await page('?entityType=otra_org')).items).toHaveLength(0);
    expect((await page('?entityId=ajeno-1')).items).toHaveLength(0);
  });

  it('el detalle nunca lleva costos, márgenes ni secretos, ni anidados', async () => {
    await seed({
      entityType: 'fuga_prueba',
      entityId: 'fuga-1',
      before: {
        name: 'Bujía',
        unitCost: '45.50',
        minMargin: '0.25',
        passwordHash: '$argon2id$v=19$secreto-hash',
      },
      after: {
        price: '90',
        averageCost: '41.2',
        lossValue: '12.5',
        margin: '0.31',
        totpSecret: 'JBSWY3DPEHPK3PXP',
        pin: '4321',
        items: [{ productId: 'p', quantity: '2', unitCost: '40', refreshToken: 'tok-123' }],
      },
    });
    const [event] = (await page('?entityId=fuga-1')).items;
    const text = JSON.stringify(event);
    for (const secret of [
      '45.50',
      '0.25',
      'argon2id',
      '41.2',
      '12.5',
      '0.31',
      'JBSWY3',
      '4321',
      'tok-123',
    ]) {
      expect(text).not.toContain(secret);
    }
    for (const key of [
      'unitCost',
      'minMargin',
      'passwordHash',
      'averageCost',
      'lossValue',
      'margin',
      'totpSecret',
      'pin',
      'refreshToken',
    ]) {
      expect(text).not.toContain(`"${key}"`);
    }
    // Lo que no es sensible sigue.
    expect(event!.before).toEqual({ name: 'Bujía' });
    expect(event!.after).toEqual({ price: '90', items: [{ productId: 'p', quantity: '2' }] });
    // Tampoco la IP ni el navegador.
    expect(Object.keys(event!)).not.toEqual(expect.arrayContaining(['ip', 'userAgent']));
  });

  it('la contraseña temporal de un alta real no aparece en la auditoría', async () => {
    const roleId = (
      await f.q<{ id: string }>(
        "select id from role where organization_id = $1 and name = 'Vendedor'",
        [ORG],
      )
    )[0]!.id;
    const created = await f.request('POST', '/api/v1/users', admin, {
      username: 'auditoria1',
      fullName: 'Auditoría Uno',
      roleId,
      branchId: SC1.id,
    });
    expect(created.statusCode).toBe(201);
    const temporary = created.json<{ temporaryPassword: string }>().temporaryPassword;
    const events = await page('?limit=200');
    const text = JSON.stringify(events);
    expect(text).not.toContain(temporary);
    expect(events.items.some((e) => e.action === 'user.created')).toBe(true);
  });

  it('las opciones traen las acciones del catálogo, las entidades y los usuarios', async () => {
    const res = await f.get(url('/options'), admin);
    expect(res.statusCode).toBe(200);
    const options = res.json<{
      actions: { action: string; category: string }[];
      entityTypes: string[];
      users: { username: string }[];
    }>();
    expect(options.actions).toContainEqual({ action: 'user.created', category: 'domain' });
    expect(options.entityTypes).toEqual(
      expect.arrayContaining(['app_user', 'transfer', 'fuga_prueba']),
    );
    expect(options.users.map((u) => u.username)).toContain('admin');
  });
});
