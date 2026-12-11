// Resolución de la diferencia de una transferencia (OLEADA 3): reponer al origen, dar de baja y
// reclamar. Cada una con su permiso, su motivo, su movimiento en el kardex (salvo el reclamo, que no
// mueve stock) y su auditoría sin costos. El saldo siempre es la suma de los movimientos.
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { SC1, SC2, useIdorFixture } from '../../testing/idor-fixture.js';

const ORG = DEV_SEED.organization.id;

interface Resolution {
  id: string;
  action: string;
  quantity: string;
  reason: string;
  lossValue?: string | null;
}
interface Item {
  id: string;
  productId: string;
  quantitySent: string | null;
  quantityReceived: string | null;
  difference: string | null;
  pendingDifference: string | null;
  resolutions: Resolution[];
}
interface Transfer {
  id: string;
  status: string;
  hasPendingDifference: boolean;
  can: { resolve: boolean; replenish: boolean; writeOff: boolean };
  items: Item[];
}

describe('diferencias de transferencia', () => {
  const f = useIdorFixture();
  let admin: string;
  const p = { a: '', b: '' };
  let t1: Transfer; // A: enviado 10, recibido 4 → diferencia 6
  let t2: Transfer; // B: enviado 5, recibido 2 → diferencia 3

  let roleSeq = 0;
  const code = (res: { json: <T>() => T }) => res.json<{ error: { code: string } }>().error.code;
  const post = (token: string, url: string, body: Record<string, unknown> = {}) =>
    f.request('POST', url, token, body);
  const roleWith = async (name: string, keys: string[]) => {
    const [role] = await f.q<{ id: string }>(
      "insert into role (organization_id, name, scope) values ($1, $2, 'BRANCH') returning id",
      [ORG, name],
    );
    for (const key of keys) {
      await f.q('insert into role_permission (role_id, permission_key) values ($1, $2)', [
        role!.id,
        key,
      ]);
    }
    return role!.id;
  };
  const userToken = async (keys: string[], branchId: string) =>
    (
      await f.login(
        (await f.createUser(await roleWith(`R${++roleSeq} ${keys.join()}`, keys), branchId))
          .username,
      )
    ).token;
  const product = async (name: string) => {
    const res = await f.request('POST', '/api/v1/productos', admin, {
      name,
      locations: [
        { branchId: SC1.id, location: 'a-1' },
        { branchId: SC2.id, location: 'b-1' },
      ],
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string }>().id;
  };
  const enter = async (productId: string, quantity: string, unitCost: string) => {
    const res = await f.request('POST', '/api/v1/stock/ajustes', admin, {
      productId,
      branchId: SC1.id,
      quantity,
      unitCost,
      reason: 'conteo inicial',
    });
    expect(res.statusCode, res.body).toBe(201);
  };
  const shipAndReceive = async (productId: string, sent: string, received: string) => {
    const created = await post(admin, '/api/v1/transferencias', {
      originBranchId: SC1.id,
      destinationBranchId: SC2.id,
      items: [{ productId, quantity: sent }],
    });
    expect(created.statusCode, created.body).toBe(201);
    const id = created.json<Transfer>().id;
    expect((await post(admin, `/api/v1/transferencias/${id}/enviar`)).statusCode).toBe(200);
    const view = (await f.get(`/api/v1/transferencias/${id}`, admin)).json<Transfer>();
    const res = await post(admin, `/api/v1/transferencias/${id}/recibir`, {
      items: [
        { itemId: view.items[0]!.id, quantity: received, differenceReason: 'Faltaron cajas' },
      ],
    });
    expect(res.statusCode, res.body).toBe(200);
    return res.json<Transfer>();
  };
  const resolve = (
    token: string,
    transfer: Transfer,
    action: string,
    quantity: string,
    reason = 'Se revisó el envío con el transportista',
  ) =>
    post(token, `/api/v1/transferencias/${transfer.id}/diferencia`, {
      itemId: transfer.items[0]!.id,
      action,
      quantity,
      reason,
    });
  const reload = async (t: Transfer) =>
    (await f.get(`/api/v1/transferencias/${t.id}`, admin)).json<Transfer>();
  const zone = async (productId: string, branchId: string) =>
    (
      await f.q<{ total: string }>(
        `select coalesce(sum(sb.quantity), 0)::text as total from stock_balance sb
         join location l on l.id = sb.location_id and l.kind = 'ZONE'
         where sb.product_id = $1 and sb.branch_id = $2`,
        [productId, branchId],
      )
    )[0]!.total;
  const transit = async (productId: string, branchId: string) =>
    (
      await f.q<{ total: string }>(
        `select coalesce(sum(sb.quantity), 0)::text as total from stock_balance sb
         join location l on l.id = sb.location_id and l.kind = 'IN_TRANSIT'
         where sb.product_id = $1 and sb.branch_id = $2`,
        [productId, branchId],
      )
    )[0]!.total;
  const movements = (productId: string) =>
    f.q<{ type: string; branch: string; quantity: string; unit_cost: string; kind: string }>(
      `select m.type::text, b.code as branch, m.quantity::text, m.unit_cost::text, l.kind::text
       from stock_movement m join branch b on b.id = m.branch_id
       join location l on l.id = m.location_id
       where m.product_id = $1 order by m.created_at, m.quantity`,
      [productId],
    );
  // El saldo de cada ubicación es exactamente la suma de sus movimientos (CLAUDE.md §3).
  const balancesMatchKardex = async () => {
    const off = await f.q<{ product_id: string }>(
      `select coalesce(s.product_id, m.product_id) as product_id
       from stock_balance s
       full join (select product_id, branch_id, location_id, sum(quantity) as q
                  from stock_movement group by 1, 2, 3) m
         on m.product_id = s.product_id and m.branch_id = s.branch_id and m.location_id = s.location_id
       where coalesce(s.quantity, 0) <> coalesce(m.q, 0)`,
    );
    expect(off).toEqual([]);
  };

  it('prepara dos transferencias recibidas con diferencia', async () => {
    admin = await f.adminToken();
    p.a = await product('DIF Filtro');
    p.b = await product('DIF Bujía');
    await enter(p.a, '20', '10');
    await enter(p.b, '8', '25');
    t1 = await shipAndReceive(p.a, '10', '4');
    t2 = await shipAndReceive(p.b, '5', '2');
    expect(t1.status).toBe('PARTIALLY_RECEIVED');
    expect(t1.items[0]).toMatchObject({ difference: '6', pendingDifference: '6' });
    expect(await transit(p.a, SC2.id)).toBe('6.000');
    expect(await zone(p.a, SC1.id)).toBe('10.000');
  });

  describe('reclamar', () => {
    it('deja la nota, no mueve stock y la diferencia sigue pendiente', async () => {
      const before = await movements(p.a);
      const res = await resolve(admin, t1, 'CLAIM', '2', 'Reclamado al transportista, guía 123');
      expect(res.statusCode, res.body).toBe(200);
      const view = res.json<Transfer>();
      expect(view.items[0]!.pendingDifference).toBe('6');
      expect(view.hasPendingDifference).toBe(true);
      expect(view.items[0]!.resolutions).toHaveLength(1);
      expect(view.items[0]!.resolutions[0]).toMatchObject({
        action: 'CLAIM',
        quantity: '2',
        reason: 'Reclamado al transportista, guía 123',
      });
      expect(await movements(p.a)).toEqual(before);
      expect(await transit(p.a, SC2.id)).toBe('6.000');
    });
  });

  describe('reponer al origen', () => {
    it('sale del tránsito y entra en la zona del origen al costo del envío', async () => {
      const res = await resolve(admin, t1, 'REPLENISH', '2', 'Apareció en el almacén de origen');
      expect(res.statusCode, res.body).toBe(200);
      const view = res.json<Transfer>();
      expect(view.items[0]!.pendingDifference).toBe('4');
      expect(await transit(p.a, SC2.id)).toBe('4.000');
      expect(await zone(p.a, SC1.id)).toBe('12.000');
      const kardex = await movements(p.a);
      const tail = kardex.slice(-2);
      expect(tail.map((m) => [m.type, m.branch, m.quantity, m.kind])).toEqual([
        ['TRANSIT_OUT', 'SC2', '-2.000', 'IN_TRANSIT'],
        ['TRANSFER_IN', 'SC1', '2.000', 'ZONE'],
      ]);
      expect(tail.map((m) => Number(m.unit_cost))).toEqual([10, 10]);
      const [avg] = await f.q<{ a: string }>(
        'select average_cost::text as a from product_cost where product_id = $1 and branch_id = $2',
        [p.a, SC1.id],
      );
      expect(Number(avg!.a)).toBe(10);
    });
  });

  describe('dar de baja', () => {
    it('ajuste negativo en el tránsito y pérdida valorada al costo del envío', async () => {
      const res = await resolve(
        admin,
        t1,
        'WRITE_OFF',
        '3',
        'Cajas dañadas, no hay forma de recuperarlas',
      );
      expect(res.statusCode, res.body).toBe(200);
      const view = res.json<Transfer>();
      expect(view.items[0]!.pendingDifference).toBe('1');
      const written = view.items[0]!.resolutions.find((r) => r.action === 'WRITE_OFF')!;
      expect(Number(written.lossValue)).toBe(30);
      expect(await transit(p.a, SC2.id)).toBe('1.000');
      // No cambia el stock vendible de ninguna sucursal.
      expect(await zone(p.a, SC1.id)).toBe('12.000');
      expect(await zone(p.a, SC2.id)).toBe('4.000');
      const last = (await movements(p.a)).at(-1)!;
      expect([last.type, last.branch, last.quantity, last.kind, Number(last.unit_cost)]).toEqual([
        'ADJUSTMENT',
        'SC2',
        '-3.000',
        'IN_TRANSIT',
        10,
      ]);
    });

    it('al resolver lo último, la diferencia deja de estar pendiente y la lista lo refleja', async () => {
      const res = await resolve(admin, t1, 'WRITE_OFF', '1', 'Último faltante, se da de baja');
      expect(res.statusCode, res.body).toBe(200);
      const view = res.json<Transfer>();
      expect(view.items[0]!.pendingDifference).toBe('0');
      expect(view.hasPendingDifference).toBe(false);
      expect(view.can).toMatchObject({ resolve: false, replenish: false, writeOff: false });
      expect(await transit(p.a, SC2.id)).toBe('0.000');
      const pending = await f.get('/api/v1/transferencias?pendingDifference=true', admin);
      const ids = pending.json<{ items: { id: string }[] }>().items.map((t) => t.id);
      expect(ids).not.toContain(t1.id);
      expect(ids).toContain(t2.id);
      const resolved = await f.get('/api/v1/transferencias?pendingDifference=false', admin);
      expect(resolved.json<{ items: { id: string }[] }>().items.map((t) => t.id)).toContain(t1.id);
    });
  });

  describe('lo que se rechaza', () => {
    it('más de lo pendiente, sin diferencia pendiente, sin motivo y estado incorrecto', async () => {
      const over = await resolve(admin, t2, 'WRITE_OFF', '4');
      expect([over.statusCode, code(over)]).toEqual([422, 'RESOLVE_EXCEEDS_PENDING']);
      const done = await resolve(admin, t1, 'CLAIM', '1');
      expect([done.statusCode, code(done)]).toEqual([409, 'NO_PENDING_DIFFERENCE']);
      const noReason = await post(admin, `/api/v1/transferencias/${t2.id}/diferencia`, {
        itemId: t2.items[0]!.id,
        action: 'WRITE_OFF',
        quantity: '1',
        reason: ' ',
      });
      expect(noReason.statusCode).toBe(422);
      const zero = await resolve(admin, t2, 'CLAIM', '0');
      expect(zero.statusCode).toBe(422);
      // Una transferencia solo enviada, sin recibir, no tiene diferencia que resolver.
      const created = await post(admin, '/api/v1/transferencias', {
        originBranchId: SC1.id,
        destinationBranchId: SC2.id,
        items: [{ productId: p.b, quantity: '1' }],
      });
      const sentId = created.json<Transfer>().id;
      await post(admin, `/api/v1/transferencias/${sentId}/enviar`);
      const sent = (await f.get(`/api/v1/transferencias/${sentId}`, admin)).json<Transfer>();
      const early = await resolve(admin, sent, 'CLAIM', '1');
      expect([early.statusCode, code(early)]).toEqual([409, 'TRANSFER_INVALID_STATE']);
      // Una línea de otra transferencia.
      const alien = await post(admin, `/api/v1/transferencias/${t2.id}/diferencia`, {
        itemId: t1.items[0]!.id,
        action: 'CLAIM',
        quantity: '1',
        reason: 'Nota cualquiera',
      });
      expect([alien.statusCode, code(alien)]).toEqual([422, 'TRANSFER_ITEM_UNKNOWN']);
      // Nada de eso movió stock.
      expect(await transit(p.b, SC2.id)).toBe('4.000'); // 3 de diferencia + 1 en camino
    });

    it('la base también lo impide: un INSERT directo que supera lo pendiente falla', async () => {
      await expect(
        f.q(
          `insert into transfer_difference (organization_id, transfer_id, transfer_item_id, action,
             quantity, reason, created_by)
           select organization_id, transfer_id, id, 'CLAIM', 99, 'nota', $2 from transfer_item
           where id = $1`,
          [t2.items[0]!.id, DEV_SEED.users[0].id],
        ),
      ).rejects.toThrow(/supera lo que sigue pendiente/);
    });

    it('una resolución no se edita ni se borra', async () => {
      await expect(f.q("update transfer_difference set reason = 'otra cosa'")).rejects.toThrow();
      await expect(f.q('delete from transfer_difference')).rejects.toThrow();
    });
  });

  describe('permisos', () => {
    it('reclamar pide transferencia.resolver en el destino; sin él, 404 o 403', async () => {
      const onlyOrigin = await userToken(['transferencia.resolver', 'transferencia.ver'], SC1.id);
      expect((await resolve(onlyOrigin, t2, 'CLAIM', '1')).statusCode).toBe(404);
      const viewer = await userToken(['transferencia.ver'], SC2.id);
      expect((await resolve(viewer, t2, 'CLAIM', '1')).statusCode).toBe(403);
      const seller = (await f.login((await f.createSeller()).username)).token;
      expect((await resolve(seller, t2, 'CLAIM', '1')).statusCode).toBe(403);
      const resolver = await userToken(['transferencia.resolver', 'transferencia.ver'], SC2.id);
      expect((await resolve(resolver, t2, 'CLAIM', '1', 'Reclamo de prueba')).statusCode).toBe(200);
    });

    it('reponer pide además el permiso en el origen y dar de baja, stock.ajustar en el destino', async () => {
      const resolver = await userToken(['transferencia.resolver', 'transferencia.ver'], SC2.id);
      const replenish = await resolve(resolver, t2, 'REPLENISH', '1');
      expect(replenish.statusCode).toBe(404);
      const writeOff = await resolve(resolver, t2, 'WRITE_OFF', '1');
      expect(writeOff.statusCode).toBe(404);
      // Con stock.ajustar sí.
      const adjuster = await userToken(
        ['transferencia.resolver', 'transferencia.ver', 'stock.ajustar'],
        SC2.id,
      );
      expect((await resolve(adjuster, t2, 'WRITE_OFF', '1', 'Baja autorizada')).statusCode).toBe(
        200,
      );
      // Nada se movió por los rechazos: B tenía 3 pendientes y solo se dio de baja 1 (más 1 que sigue
      // en camino en otra transferencia enviada).
      expect((await reload(t2)).items[0]!.pendingDifference).toBe('2');
      expect(await transit(p.b, SC2.id)).toBe('3.000');
    });

    it('la pantalla recibe qué puede hacer cada quien y la API lo exige igual', async () => {
      const resolver = await userToken(['transferencia.resolver', 'transferencia.ver'], SC2.id);
      const view = (await f.get(`/api/v1/transferencias/${t2.id}`, resolver)).json<Transfer>();
      expect(view.can).toMatchObject({ resolve: true, replenish: false, writeOff: false });
      const asAdmin = await reload(t2);
      expect(asAdmin.can).toMatchObject({ resolve: true, replenish: true, writeOff: true });
    });
  });

  describe('costos y auditoría', () => {
    it('quien no ve costos no recibe la pérdida ni el costo', async () => {
      const resolver = await userToken(['transferencia.resolver', 'transferencia.ver'], SC2.id);
      const view = await f.get(`/api/v1/transferencias/${t1.id}`, resolver);
      expect(view.json<Transfer>().items[0]!.resolutions.length).toBeGreaterThan(0);
      expect(view.body).not.toMatch(/lossValue|unitCost|lineCost|totalCost/);
      // El admin sí la ve.
      expect(JSON.stringify(await reload(t1))).toContain('lossValue');
    });

    it('cada resolución queda auditada con motivo, movimientos y sin costos', async () => {
      const events = await f.q<{ action: string; reason: string | null; after: unknown }>(
        `select action, reason, after from audit_event
         where entity_type = 'transfer' and entity_id = $1 and action like 'transfer.difference_%'
         order by occurred_at, id`,
        [t1.id],
      );
      expect(events.map((e) => e.action)).toEqual([
        'transfer.difference_claimed',
        'transfer.difference_replenished',
        'transfer.difference_written_off',
        'transfer.difference_written_off',
      ]);
      expect(events.every((e) => (e.reason ?? '').length >= 3)).toBe(true);
      expect(JSON.stringify(events)).not.toMatch(/unitCost|unit_cost|lossValue|loss_value|cost/i);
      const moved = events.map((e) => (e.after as { movementIds: string[] }).movementIds.length);
      expect(moved).toEqual([0, 2, 1, 1]);
      // Un reclamo no baja lo pendiente; las demás, sí.
      const pendingAfter = events.map((e) => Number((e.after as { pending: string }).pending));
      expect(pendingAfter).toEqual([6, 4, 1, 0]);
    });
  });

  describe('concurrencia e invariante de saldos', () => {
    it('dos bajas a la vez sobre lo mismo: una pasa y la otra ya no encuentra pendiente, sin pasar de lo pendiente', async () => {
      const t = await reload(t2);
      expect(t.items[0]!.pendingDifference).toBe('2');
      const results = await Promise.all([
        resolve(admin, t, 'WRITE_OFF', '2', 'Baja simultánea uno'),
        resolve(admin, t, 'WRITE_OFF', '2', 'Baja simultánea dos'),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      expect(await transit(p.b, SC2.id)).toBe('1.000');
      expect((await reload(t2)).items[0]!.pendingDifference).toBe('0');
    });

    it('el saldo de cada ubicación es la suma de sus movimientos y el tránsito cuadra con las líneas', async () => {
      await balancesMatchKardex();
      const lines = await f.q<{ product_id: string; branch: string; pending: string }>(
        `select ti.product_id, ti.destination_branch_id as branch,
           (ti.quantity_sent - coalesce(ti.quantity_received, 0) - coalesce((
             select sum(d.quantity) from transfer_difference d
             where d.transfer_item_id = ti.id and d.action <> 'CLAIM'), 0))::text as pending
         from transfer_item ti where ti.quantity_sent is not null`,
      );
      const expected = new Map<string, number>();
      for (const line of lines) {
        const key = `${line.product_id}|${line.branch}`;
        expected.set(key, (expected.get(key) ?? 0) + Number(line.pending));
      }
      for (const [key, pending] of expected) {
        const [productId, branchId] = key.split('|') as [string, string];
        expect(Number(await transit(productId, branchId))).toBe(pending);
      }
    });
  });
});
