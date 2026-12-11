// Transferencias entre sucursales (OLEADA 2) contra la API real y PostgreSQL: solicitada → enviada →
// recibida (completa o con diferencia), cancelación con motivo, kardex con tránsito, costo del
// destino, permisos por sucursal, auditoría sin costos y la carrera por el último ítem.
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { SC1, SC2, useIdorFixture } from '../../testing/idor-fixture.js';

const ORG = DEV_SEED.organization.id;
const SC3 = DEV_SEED.branches[3];

interface Item {
  id: string;
  productId: string;
  quantityRequested: string;
  quantitySent: string | null;
  quantityReceived: string | null;
  difference: string | null;
  differenceReason: string | null;
  destinationLocation: string | null;
  unitCost?: string | null;
  lineCost?: string | null;
}
interface Transfer {
  id: string;
  number: number;
  status: string;
  hasPendingDifference: boolean;
  can: { send: boolean; receive: boolean; cancel: boolean };
  totalCost?: string | null;
  items: Item[];
}
interface ErrorBody {
  error: { code: string };
}

describe('transferencias entre sucursales', () => {
  const f = useIdorFixture();
  let admin: string;
  let requester: string; // pide para SC2
  let sender: string; // envía desde SC1
  let receiver: string; // recibe en SC2
  let outsider: string; // solo ve SC3
  const p = { a: '', b: '', c: '', d: '' };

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
  const userToken = async (roleId: string, branchId: string) =>
    (await f.login((await f.createUser(roleId, branchId)).username)).token;
  const code = (res: { json: <T>() => T }) => res.json<ErrorBody>().error.code;
  const post = (token: string, url: string, body: Record<string, unknown> = {}) =>
    f.request('POST', url, token, body);
  const product = async (name: string, locations: { branchId: string; location: string }[]) => {
    const res = await f.request('POST', '/api/v1/productos', admin, { name, locations });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string }>().id;
  };
  const enter = async (productId: string, branchId: string, quantity: string, unitCost: string) => {
    const res = await f.request('POST', '/api/v1/stock/ajustes', admin, {
      productId,
      branchId,
      quantity,
      unitCost,
      reason: 'conteo inicial',
    });
    expect(res.statusCode, res.body).toBe(201);
  };
  const request = async (items: { productId: string; quantity: string }[], by = requester) => {
    const res = await post(by, '/api/v1/transferencias', {
      originBranchId: SC1.id,
      destinationBranchId: SC2.id,
      items,
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<Transfer>();
  };
  const stockAt = async (productId: string, branchId: string) => {
    const [row] = await f.q<{ total: string }>(
      `select coalesce(sum(sb.quantity), 0)::text as total from stock_balance sb
       join location l on l.id = sb.location_id and l.kind = 'ZONE'
       where sb.product_id = $1 and sb.branch_id = $2`,
      [productId, branchId],
    );
    return row!.total;
  };
  const transitAt = async (productId: string, branchId: string) => {
    const [row] = await f.q<{ total: string }>(
      `select coalesce(sum(sb.quantity), 0)::text as total from stock_balance sb
       join location l on l.id = sb.location_id and l.kind = 'IN_TRANSIT'
       where sb.product_id = $1 and sb.branch_id = $2`,
      [productId, branchId],
    );
    return row!.total;
  };
  const average = async (productId: string, branchId: string) => {
    const [row] = await f.q<{ a: string | null }>(
      'select average_cost::text as a from product_cost where product_id = $1 and branch_id = $2',
      [productId, branchId],
    );
    return row?.a ?? null;
  };

  it('prepara usuarios por sucursal y productos con stock y costo', async () => {
    admin = await f.adminToken();
    const view = 'transferencia.ver';
    requester = await userToken(
      await roleWith('Pide SC2', ['transferencia.solicitar', view]),
      SC2.id,
    );
    sender = await userToken(await roleWith('Envía SC1', ['transferencia.enviar', view]), SC1.id);
    receiver = await userToken(
      await roleWith('Recibe SC2', ['transferencia.recibir', view]),
      SC2.id,
    );
    outsider = await userToken(await roleWith('Ve SC3', [view]), SC3.id);

    p.a = await product('TRF Filtro de aceite', [
      { branchId: SC1.id, location: 'a-1' },
      { branchId: SC2.id, location: 'b-1' },
    ]);
    p.b = await product('TRF Bujía', [{ branchId: SC1.id, location: 'a-2' }]);
    p.c = await product('TRF Último ítem', [{ branchId: SC1.id, location: 'a-3' }]);
    p.d = await product('TRF Sin costo en destino', [{ branchId: SC1.id, location: 'a-4' }]);
    await enter(p.a, SC1.id, '10', '10');
    await enter(p.a, SC2.id, '4', '16');
    await enter(p.b, SC1.id, '4', '20');
    await enter(p.c, SC1.id, '1', '30');
    await enter(p.d, SC1.id, '5', '7');
  });

  describe('camino completo con diferencia', () => {
    let transfer: Transfer;

    it('solicitar: nace SOLICITADA, no mueve stock y quien pide no ve costos', async () => {
      transfer = await request([
        { productId: p.a, quantity: '6' },
        { productId: p.b, quantity: '4' },
      ]);
      expect(transfer.status).toBe('REQUESTED');
      expect(transfer.items.map((i) => i.quantityRequested)).toEqual(['6', '4']);
      expect(transfer.can).toEqual({
        send: false,
        receive: false,
        cancel: false,
        resolve: false,
        replenish: false,
        writeOff: false,
      });
      expect(JSON.stringify(transfer)).not.toContain('unitCost');
      expect(await stockAt(p.a, SC1.id)).toBe('10.000');
      expect(await transitAt(p.a, SC2.id)).toBe('0');
    });

    it('rechaza lo que no corresponde: mismo origen y destino, otra sucursal, producto repetido', async () => {
      const same = await post(requester, '/api/v1/transferencias', {
        originBranchId: SC2.id,
        destinationBranchId: SC2.id,
        items: [{ productId: p.a, quantity: '1' }],
      });
      expect([same.statusCode, code(same)]).toEqual([422, 'TRANSFER_SAME_BRANCH']);
      // Pedir para SC1 sin transferencia.solicitar allí.
      const foreign = await post(requester, '/api/v1/transferencias', {
        originBranchId: SC2.id,
        destinationBranchId: SC1.id,
        items: [{ productId: p.a, quantity: '1' }],
      });
      expect(foreign.statusCode).toBe(404);
      const twice = await post(requester, '/api/v1/transferencias', {
        originBranchId: SC1.id,
        destinationBranchId: SC2.id,
        items: [
          { productId: p.a, quantity: '1' },
          { productId: p.a, quantity: '2' },
        ],
      });
      expect([twice.statusCode, code(twice)]).toEqual([422, 'TRANSFER_DUPLICATE_PRODUCT']);
      const zero = await post(requester, '/api/v1/transferencias', {
        originBranchId: SC1.id,
        destinationBranchId: SC2.id,
        items: [{ productId: p.a, quantity: '0' }],
      });
      expect(zero.statusCode).toBe(422);
    });

    it('ver: el origen y el destino la ven, otra sucursal no (404) y sin permiso, 403', async () => {
      for (const token of [requester, sender, receiver, admin]) {
        expect((await f.get(`/api/v1/transferencias/${transfer.id}`, token)).statusCode).toBe(200);
      }
      expect((await f.get(`/api/v1/transferencias/${transfer.id}`, outsider)).statusCode).toBe(404);
      const list = await f.get('/api/v1/transferencias', outsider);
      expect(list.json<{ items: unknown[] }>().items).toEqual([]);
      const seller = (await f.login((await f.createSeller()).username)).token;
      expect((await f.get('/api/v1/transferencias', seller)).statusCode).toBe(403);
    });

    it('no se puede recibir antes de enviar ni enviar sin permiso en el origen', async () => {
      const early = await post(receiver, `/api/v1/transferencias/${transfer.id}/recibir`, {
        items: transfer.items.map((i) => ({ itemId: i.id, quantity: '1' })),
      });
      expect([early.statusCode, code(early)]).toEqual([409, 'TRANSFER_INVALID_STATE']);
      // El que pide (destino) no envía; el receptor tampoco.
      // Sin transferencia.enviar en su sucursal activa, ni entra (403).
      expect(
        (await post(requester, `/api/v1/transferencias/${transfer.id}/enviar`)).statusCode,
      ).toBe(403);
      expect(
        (await post(receiver, `/api/v1/transferencias/${transfer.id}/enviar`)).statusCode,
      ).toBe(403);
      // Con el permiso, pero en otra sucursal: 404, como cualquier recurso ajeno.
      const senderSc3 = await userToken(
        await roleWith('Envía SC3', ['transferencia.enviar']),
        SC3.id,
      );
      expect(
        (await post(senderSc3, `/api/v1/transferencias/${transfer.id}/enviar`)).statusCode,
      ).toBe(404);
    });

    it('enviar más de lo pedido se rechaza y no mueve nada', async () => {
      const res = await post(sender, `/api/v1/transferencias/${transfer.id}/enviar`, {
        items: [{ itemId: transfer.items[0]!.id, quantity: '7' }],
      });
      expect([res.statusCode, code(res)]).toEqual([422, 'SENT_EXCEEDS_REQUESTED']);
      expect(await stockAt(p.a, SC1.id)).toBe('10.000');
    });

    it('enviar: sale del origen y queda en tránsito, que no cuenta en ninguna sucursal', async () => {
      const res = await post(sender, `/api/v1/transferencias/${transfer.id}/enviar`, {
        items: [{ itemId: transfer.items[1]!.id, quantity: '3' }],
      });
      expect(res.statusCode, res.body).toBe(200);
      const sent = res.json<Transfer>();
      expect(sent.status).toBe('SENT');
      expect(sent.items.map((i) => i.quantitySent)).toEqual(['6', '3']);
      // El que envía no ve costos.
      expect(JSON.stringify(sent)).not.toContain('unitCost');
      expect(await stockAt(p.a, SC1.id)).toBe('4.000');
      expect(await stockAt(p.b, SC1.id)).toBe('1.000');
      // Destino: lo que ya tenía, sin lo enviado.
      expect(await stockAt(p.a, SC2.id)).toBe('4.000');
      expect(await transitAt(p.a, SC2.id)).toBe('6.000');
      expect(await transitAt(p.b, SC2.id)).toBe('3.000');
      // Y nada en el origen es tránsito.
      expect(await transitAt(p.a, SC1.id)).toBe('0');
      const types = await f.q<{
        type: string;
        branch: string;
        quantity: string;
        unit_cost: string;
      }>(
        `select m.type, b.code as branch, m.quantity::text, m.unit_cost::text from stock_movement m
         join branch b on b.id = m.branch_id
         where m.reference_id = $1 and m.product_id = $2 order by m.created_at, m.type`,
        [transfer.id, p.a],
      );
      expect(types.map((t) => [t.type, t.branch, t.quantity])).toEqual([
        ['TRANSFER_OUT', 'SC1', '-6.000'],
        ['TRANSIT_IN', 'SC2', '6.000'],
      ]);
      // Valorada al promedio del origen.
      expect(types.map((t) => Number(t.unit_cost))).toEqual([10, 10]);
    });

    it('lo enviado no se puede cancelar', async () => {
      const canceller = await userToken(
        await roleWith('Cancela', ['transferencia.cancelar', 'transferencia.ver']),
        SC1.id,
      );
      const res = await post(canceller, `/api/v1/transferencias/${transfer.id}/cancelar`, {
        reason: 'Ya no se necesita',
      });
      expect([res.statusCode, code(res)]).toEqual([409, 'TRANSFER_INVALID_STATE']);
    });

    it('recibir: valida lo que la pantalla bloquea (ubicación, motivo, sobrante, líneas)', async () => {
      const [a, b] = transfer.items as [Item, Item];
      const url = `/api/v1/transferencias/${transfer.id}/recibir`;
      // Producto B sin zona en SC2: sin ubicación.
      const noLocation = await post(receiver, url, {
        items: [
          { itemId: a.id, quantity: '6' },
          { itemId: b.id, quantity: '2', differenceReason: 'Llegó una caja rota' },
        ],
      });
      expect([noLocation.statusCode, code(noLocation)]).toEqual([422, 'LOCATION_REQUIRED']);
      // Ubicación que no existe y no se marcó como nueva.
      const unknown = await post(receiver, url, {
        items: [
          { itemId: a.id, quantity: '6' },
          { itemId: b.id, quantity: '2', location: 'c-9', differenceReason: 'Llegó una caja rota' },
        ],
      });
      expect([unknown.statusCode, code(unknown)]).toEqual([422, 'LOCATION_UNKNOWN']);
      const noReason = await post(receiver, url, {
        items: [
          { itemId: a.id, quantity: '6' },
          { itemId: b.id, quantity: '2', location: 'c-9', newLocation: true },
        ],
      });
      expect([noReason.statusCode, code(noReason)]).toEqual([422, 'DIFFERENCE_REASON_REQUIRED']);
      const surplus = await post(receiver, url, {
        items: [
          { itemId: a.id, quantity: '7' },
          { itemId: b.id, quantity: '3', location: 'c-9', newLocation: true },
        ],
      });
      expect([surplus.statusCode, code(surplus)]).toEqual([422, 'RECEIVED_EXCEEDS_SENT']);
      const missingLine = await post(receiver, url, { items: [{ itemId: a.id, quantity: '6' }] });
      expect([missingLine.statusCode, code(missingLine)]).toEqual([
        422,
        'TRANSFER_ITEMS_INCOMPLETE',
      ]);
      // El que envía no recibe.
      expect(
        (
          await post(sender, url, {
            items: [
              { itemId: a.id, quantity: '6' },
              { itemId: b.id, quantity: '3' },
            ],
          })
        ).statusCode,
      ).toBe(403);
      // Nada se movió por los rechazos.
      expect(await stockAt(p.a, SC2.id)).toBe('4.000');
      expect(await transitAt(p.a, SC2.id)).toBe('6.000');
    });

    it('recibir con diferencia: entra con el costo del origen, el destino recalcula su promedio y el faltante queda pendiente', async () => {
      const [a, b] = transfer.items as [Item, Item];
      const res = await post(receiver, `/api/v1/transferencias/${transfer.id}/recibir`, {
        items: [
          { itemId: a.id, quantity: '6' },
          {
            itemId: b.id,
            quantity: '2',
            location: 'c-9',
            newLocation: true,
            differenceReason: 'Llegó una caja rota',
          },
        ],
      });
      expect(res.statusCode, res.body).toBe(200);
      const done = res.json<Transfer>();
      expect(done.status).toBe('PARTIALLY_RECEIVED');
      expect(done.hasPendingDifference).toBe(true);
      expect(
        done.items.map((i) => [i.quantityReceived, i.difference, i.destinationLocation]),
      ).toEqual([
        ['6', '0', 'B-1'],
        ['2', '1', 'C-9'],
      ]);
      expect(done.items[1]!.differenceReason).toBe('Llegó una caja rota');
      // Saldos: A en SC2 = 4 + 6; B en SC2 = 2 y 1 sigue en tránsito.
      expect(await stockAt(p.a, SC2.id)).toBe('10.000');
      expect(await stockAt(p.b, SC2.id)).toBe('2.000');
      expect(await transitAt(p.a, SC2.id)).toBe('0.000');
      expect(await transitAt(p.b, SC2.id)).toBe('1.000');
      // Costo: (4 × 16 + 6 × 10) / 10 = 12.4 en el destino; el origen no cambia.
      expect(Number(await average(p.a, SC2.id))).toBeCloseTo(12.4, 6);
      expect(Number(await average(p.a, SC1.id))).toBe(10);
      expect(Number(await average(p.b, SC2.id))).toBe(20);
      // Ya no se puede recibir otra vez.
      const again = await post(receiver, `/api/v1/transferencias/${transfer.id}/recibir`, {
        items: [
          { itemId: a.id, quantity: '6' },
          { itemId: b.id, quantity: '3' },
        ],
      });
      expect([again.statusCode, code(again)]).toEqual([409, 'TRANSFER_INVALID_STATE']);
    });

    it('la lista filtra por estado y por diferencia pendiente; los costos solo con producto.ver_costo', async () => {
      const pending = await f.get('/api/v1/transferencias?pendingDifference=true', admin);
      const items = pending.json<{ items: { id: string; status: string }[] }>().items;
      expect(items.map((t) => t.id)).toContain(transfer.id);
      expect(items.every((t) => t.status === 'PARTIALLY_RECEIVED')).toBe(true);
      const sentOnly = await f.get('/api/v1/transferencias?status=SENT', admin);
      expect(sentOnly.json<{ items: { id: string }[] }>().items.map((t) => t.id)).not.toContain(
        transfer.id,
      );
      const asAdmin = (
        await f.get(`/api/v1/transferencias/${transfer.id}`, admin)
      ).json<Transfer>();
      expect(Number(asAdmin.items[0]!.unitCost)).toBe(10);
      expect(Number(asAdmin.items[0]!.lineCost)).toBe(60);
      expect(Number(asAdmin.totalCost)).toBe(120);
      const asReceiver = await f.get(`/api/v1/transferencias/${transfer.id}`, receiver);
      expect(asReceiver.body).not.toMatch(/unitCost|lineCost|totalCost/);
    });

    it('queda auditada en cada paso, sin costos', async () => {
      const events = await f.q<{ action: string; after: unknown }>(
        `select action, after from audit_event where entity_type = 'transfer' and entity_id = $1
         order by occurred_at`,
        [transfer.id],
      );
      expect(events.map((e) => e.action)).toEqual([
        'transfer.requested',
        'transfer.sent',
        'transfer.received',
      ]);
      expect(JSON.stringify(events)).not.toMatch(/unitCost|unit_cost/i);
    });
  });

  describe('cancelación', () => {
    it('con motivo, antes del envío; después queda cerrada', async () => {
      const t = await request([{ productId: p.d, quantity: '2' }]);
      const canceller = await userToken(
        await roleWith('Cancela SC2', ['transferencia.cancelar', 'transferencia.ver']),
        SC2.id,
      );
      const noReason = await post(canceller, `/api/v1/transferencias/${t.id}/cancelar`, {
        reason: ' ',
      });
      expect(noReason.statusCode).toBe(422);
      expect(
        (await post(sender, `/api/v1/transferencias/${t.id}/cancelar`, { reason: 'No hace falta' }))
          .statusCode,
      ).toBe(403);
      const ok = await post(canceller, `/api/v1/transferencias/${t.id}/cancelar`, {
        reason: 'El cliente ya no lo quiere',
      });
      expect(ok.statusCode, ok.body).toBe(200);
      expect(ok.json<Transfer>().status).toBe('CANCELLED');
      const again = await post(canceller, `/api/v1/transferencias/${t.id}/cancelar`, {
        reason: 'otra vez',
      });
      expect([again.statusCode, code(again)]).toEqual([409, 'TRANSFER_INVALID_STATE']);
      const send = await post(sender, `/api/v1/transferencias/${t.id}/enviar`);
      expect([send.statusCode, code(send)]).toEqual([409, 'TRANSFER_INVALID_STATE']);
      expect(await stockAt(p.d, SC1.id)).toBe('5.000');
    });

    it('quien puede cancelar en una tercera sucursal no cancela una transferencia ajena (404)', async () => {
      const t = await request([{ productId: p.d, quantity: '1' }]);
      const foreign = await userToken(
        await roleWith('Cancela SC3', ['transferencia.cancelar', 'transferencia.ver']),
        SC3.id,
      );
      const res = await post(foreign, `/api/v1/transferencias/${t.id}/cancelar`, {
        reason: 'no es mía',
      });
      expect(res.statusCode, res.body).toBe(404);
      const [row] = await f.q<{ status: string }>('select status from transfer where id = $1', [
        t.id,
      ]);
      expect(row!.status).toBe('REQUESTED');
    });
  });

  describe('concurrencia', () => {
    it('dos transferencias del último ítem: una se envía y la otra falla limpio', async () => {
      const first = await request([{ productId: p.c, quantity: '1' }]);
      const second = await request([{ productId: p.c, quantity: '1' }]);
      const [r1, r2] = await Promise.all([
        post(sender, `/api/v1/transferencias/${first.id}/enviar`),
        post(sender, `/api/v1/transferencias/${second.id}/enviar`),
      ]);
      const codes = [r1, r2].map((r) => r.statusCode).sort();
      expect(codes).toEqual([200, 409]);
      const failed = [r1, r2].find((r) => r.statusCode === 409)!;
      expect(code(failed)).toBe('INSUFFICIENT_STOCK');
      expect(await stockAt(p.c, SC1.id)).toBe('0.000');
      expect(await transitAt(p.c, SC2.id)).toBe('1.000');
      const outs = await f.q<{ n: string }>(
        "select count(*)::text as n from stock_movement where product_id = $1 and type = 'TRANSFER_OUT'",
        [p.c],
      );
      expect(outs[0]!.n).toBe('1');
      // La que falló sigue SOLICITADA y sin rastro en el kardex.
      const stateOf = async (id: string) =>
        (await f.get(`/api/v1/transferencias/${id}`, admin)).json<Transfer>().status;
      expect([await stateOf(first.id), await stateOf(second.id)].sort()).toEqual([
        'REQUESTED',
        'SENT',
      ]);
    });

    it('dos recepciones de la misma transferencia: una entra y la otra se rechaza', async () => {
      const t = await request([{ productId: p.d, quantity: '3' }]);
      expect((await post(sender, `/api/v1/transferencias/${t.id}/enviar`)).statusCode).toBe(200);
      const line = t.items[0]!;
      const body = {
        items: [{ itemId: line.id, quantity: '3', location: 'd-1', newLocation: true }],
      };
      const [r1, r2] = await Promise.all([
        post(receiver, `/api/v1/transferencias/${t.id}/recibir`, body),
        post(receiver, `/api/v1/transferencias/${t.id}/recibir`, body),
      ]);
      expect([r1.statusCode, r2.statusCode].sort()).toEqual([200, 409]);
      expect(await stockAt(p.d, SC2.id)).toBe('3.000');
      expect(await transitAt(p.d, SC2.id)).toBe('0.000');
    });
  });

  describe('invariante del saldo', () => {
    it('el saldo de cada (producto, sucursal, ubicación) es la suma de sus movimientos', async () => {
      const bad = await f.q(
        `select sb.product_id, sb.branch_id, sb.location_id
         from stock_balance sb
         left join (select product_id, branch_id, location_id, sum(quantity) as total
                    from stock_movement group by 1, 2, 3) m
           on m.product_id = sb.product_id and m.branch_id = sb.branch_id and m.location_id = sb.location_id
         where sb.quantity is distinct from coalesce(m.total, 0)`,
      );
      expect(bad).toEqual([]);
    });

    it('lo que hay en tránsito es lo enviado y no recibido de las transferencias', async () => {
      const bad = await f.q(
        `with expected as (
           select t.destination_branch_id as branch_id, i.product_id,
                  sum(i.quantity_sent - coalesce(i.quantity_received, 0)) as pending
           from transfer t join transfer_item i on i.transfer_id = t.id
           where t.status in ('SENT', 'RECEIVED', 'PARTIALLY_RECEIVED')
           group by 1, 2),
         actual as (
           select sb.branch_id, sb.product_id, sum(sb.quantity) as total
           from stock_balance sb join location l on l.id = sb.location_id and l.kind = 'IN_TRANSIT'
           group by 1, 2)
         select 1 from expected e full join actual a using (branch_id, product_id)
         where coalesce(e.pending, 0) is distinct from coalesce(a.total, 0)`,
      );
      expect(bad).toEqual([]);
    });

    it('cada sucursal tiene a lo sumo una ubicación EN_TRÁNSITO y ninguna zona puede llamarse así', async () => {
      const transit = await f.q<{ branch_id: string; n: string }>(
        "select branch_id, count(*)::text as n from location where kind = 'IN_TRANSIT' group by 1",
      );
      expect(transit.length).toBeGreaterThan(0);
      expect(transit.every((t) => t.n === '1')).toBe(true);
      await expect(
        f.q(
          `insert into location (organization_id, branch_id, code, kind)
           values ($1, $2, 'en tránsito', 'ZONE')`,
          [ORG, SC3.id],
        ),
      ).rejects.toThrow(/location_transit_code/);
    });

    it('lo que está en tránsito no se puede sacar como si fuera stock de la sucursal', async () => {
      // SC2 tiene 2 de B en zona y 1 en tránsito: sacar 3 falla, sacar 2 no.
      const tooMuch = await f.request('POST', '/api/v1/stock/ajustes', admin, {
        productId: p.b,
        branchId: SC2.id,
        quantity: '-3',
        reason: 'prueba de tránsito',
      });
      expect([tooMuch.statusCode, code(tooMuch)]).toEqual([409, 'INSUFFICIENT_STOCK']);
      expect(await transitAt(p.b, SC2.id)).toBe('1.000');
    });

    it('el promedio del destino se calcula sobre lo que hay en zona, sin contar lo que sigue en tránsito', async () => {
      const e = await product('TRF Promedio con tránsito', [
        { branchId: SC1.id, location: 'e-1' },
        { branchId: SC2.id, location: 'e-2' },
      ]);
      await enter(e, SC1.id, '5', '10');
      await enter(e, SC2.id, '2', '20');
      const t = await request([{ productId: e, quantity: '3' }]);
      expect((await post(sender, `/api/v1/transferencias/${t.id}/enviar`)).statusCode).toBe(200);
      const line = t.items[0]!;
      const res = await post(receiver, `/api/v1/transferencias/${t.id}/recibir`, {
        items: [{ itemId: line.id, quantity: '2', differenceReason: 'Se quedó una en el camión' }],
      });
      expect(res.statusCode, res.body).toBe(200);
      expect(await transitAt(e, SC2.id)).toBe('1.000');
      // (2 × 20 + 2 × 10) / 4 = 15; si el tránsito contara como stock saldría 16.
      expect(Number(await average(e, SC2.id))).toBeCloseTo(15, 6);
    });
  });
});
