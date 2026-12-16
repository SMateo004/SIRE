// Ningún log, ni siquiera al nivel más detallado, contiene contraseñas, tokens ni costos: se recorre
// una sesión real (ingreso, ingreso fallido, alta de usuario, compra con costos, error de validación)
// y se busca cada valor sensible en todo lo que escribió el logger (OLEADA 4, monitoreo).
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { SC1, SELLER_ROLE_ID, useIdorFixture } from '../../testing/idor-fixture.js';

const ORG = DEV_SEED.organization.id;
const CENTRAL = DEV_SEED.branches[0];
const logLines: string[] = [];

describe('los logs no llevan secretos ni costos', () => {
  const f = useIdorFixture(undefined, {
    logTo: { write: (line: string) => void logLines.push(line) },
  });

  it('recorre una sesión con datos sensibles y no deja ninguno en el log', async () => {
    const admin = await f.adminToken();
    const sensitive: string[] = [admin];

    // Ingreso fallido con una contraseña inventada en esta corrida.
    const wrong = `incorrecta-${randomBytes(9).toString('base64url')}`;
    sensitive.push(wrong);
    const failed = await f.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      remoteAddress: '10.9.8.7',
      payload: { username: 'nadie', password: wrong, organization: DEV_SEED.organization.slug },
    });
    expect(failed.statusCode).toBeGreaterThanOrEqual(400);

    // Ingreso bueno: el token y la cookie de sesión.
    const user = await f.createUser(SELLER_ROLE_ID, SC1.id);
    const session = await f.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      remoteAddress: '10.9.8.8',
      payload: {
        username: user.username,
        password: f.password,
        organization: DEV_SEED.organization.slug,
      },
    });
    expect(session.statusCode).toBe(200);
    sensitive.push(f.password, session.json<{ accessToken: string }>().accessToken);
    for (const cookie of [session.headers['set-cookie']].flat()) {
      if (cookie) sensitive.push(String(cookie).split(';')[0]!.split('=').slice(1).join('='));
    }

    // Compra con costos de cifras que no se repiten en ninguna otra parte del log.
    const [{ id: productId }] = (await f.q<{ id: string }>(
      'insert into product (organization_id, sku, name) values ($1, $2, $3) returning id',
      [ORG, `LOG-${randomBytes(3).toString('hex')}`, 'Repuesto del test de logs'],
    )) as [{ id: string }];
    const unitCost = '7351.37';
    const freight = '4412.91';
    const purchase = await f.request('POST', '/api/v1/compras', admin, {
      branchId: CENTRAL.id,
      supplierName: 'Proveedor ficticio',
      items: [{ productId, quantity: '3', unitCost, location: 'Z-01' }],
      extraCosts: [{ kind: 'FREIGHT', amount: freight, allocation: 'BY_VALUE' }],
    });
    expect(purchase.statusCode).toBe(201);
    const real = purchase.json<{ items: { realUnitCost: string }[] }>().items[0]!.realUnitCost;
    sensitive.push(unitCost, freight, real);

    // Un error de validación con un costo en el cuerpo.
    const invalid = await f.request('POST', '/api/v1/compras', admin, {
      branchId: 'no-es-un-uuid',
      items: [{ productId, quantity: '1', unitCost: '8123.45', location: 'Z-01' }],
    });
    expect(invalid.statusCode).toBeGreaterThanOrEqual(400);
    sensitive.push('8123.45');

    const out = logLines.join('');
    expect(out.length).toBeGreaterThan(0);
    for (const value of sensitive) {
      expect(value.length).toBeGreaterThan(3);
      expect(out, `el log no debe contener ${value.slice(0, 3)}…`).not.toContain(value);
    }
  });
});
