// Dos cambios de precio simultáneos del mismo producto, contra PostgreSQL. La carrera se fuerza: el
// primero toma el cerrojo del producto y se detiene justo después de leer el precio vigente; entonces
// entra el segundo desde otra conexión. Con el cerrojo (FOR UPDATE en setPrice), el segundo espera y
// su "precio anterior" en la auditoría es el que fijó el primero. Sin el cerrojo (mutación P-M1), el
// segundo termina antes, el primero lee el precio del segundo y la cadena de auditoría queda cruzada.
import {
  appUser,
  createDatabase,
  type Database,
  type DatabaseConnection,
  organization,
  product,
  type Transaction,
} from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuditService } from '../../infra/audit/index.js';
import { PricingService } from './internal/pricing.service.js';

let tdb: TestDatabase;
let rw: DatabaseConnection;
let owner: DatabaseConnection;
const ids = { org: '', user: '', product: '' };

interface AuditedChange {
  before: { price: string | null };
  after: { price: string };
}

/** Auditoría en memoria: solo interesa qué "antes" y "después" vio cada cambio. */
function memoryAudit(events: AuditedChange[]): AuditService {
  return {
    record: (_tx: unknown, event: AuditedChange) => {
      events.push(event);
      return Promise.resolve();
    },
  } as unknown as AuditService;
}

/** Detiene la primera lectura del precio vigente hasta que el test la suelte. */
class GatedPricingService extends PricingService {
  gate: Promise<void> | null = null;
  reachedGate: () => void = () => undefined;

  override async currentPrices(
    tx: Transaction | Database,
    organizationId: string,
    productIds: readonly string[],
  ): Promise<Map<string, string>> {
    const gate = this.gate;
    this.gate = null;
    if (gate) {
      this.reachedGate();
      await gate;
    }
    return super.currentPrices(tx, organizationId, productIds);
  }
}

/** Espera a que el cambio termine o quede esperando un cerrojo; lo que pase primero. */
async function settledOrBlocked(pending: Promise<unknown>): Promise<'committed' | 'blocked'> {
  let done = false;
  void pending.then(
    () => (done = true),
    () => (done = true),
  );
  for (let i = 0; i < 200; i++) {
    if (done) return 'committed';
    // Con el mismo rol (app_rw): PostgreSQL oculta las esperas de otros roles a quien no es superusuario.
    const { rows } = await rw.pool.query<{ waiting: string }>(
      `select count(*)::text as waiting from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`,
    );
    if (rows[0] && rows[0].waiting !== '0') return 'blocked';
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('El segundo cambio no terminó ni quedó bloqueado en 10 s');
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  await tdb.migrate();
  owner = createDatabase(tdb.url('app_owner'));
  rw = createDatabase(tdb.url('app_rw'), { max: 4 });
  const [org] = await owner.db
    .insert(organization)
    .values({ name: 'Carrera de precios' })
    .returning();
  ids.org = org!.id;
  const [user] = await owner.db
    .insert(appUser)
    .values({
      organizationId: ids.org,
      username: 'duena',
      fullName: 'Dueña',
      passwordHash: 'sin-uso-en-este-test',
    })
    .returning();
  ids.user = user!.id;
  const [prod] = await owner.db
    .insert(product)
    .values({ organizationId: ids.org, name: 'Producto con dos precios' })
    .returning();
  ids.product = prod!.id;
}, 600_000);

afterAll(async () => {
  await rw?.pool.end();
  await owner?.pool.end();
  await tdb?.container.stop();
});

describe('dos cambios de precio simultáneos del mismo producto', () => {
  it('el segundo espera al primero y la auditoría encadena antes y después', async () => {
    const events: AuditedChange[] = [];
    const service = new GatedPricingService(rw.db, memoryAudit(events));
    let release!: () => void;
    service.gate = new Promise<void>((resolve) => (release = resolve));
    const reached = new Promise<void>((resolve) => (service.reachedGate = resolve));
    const change = (price: string) =>
      service.setPrice({
        organizationId: ids.org,
        userId: ids.user,
        productId: ids.product,
        price,
      });

    const first = change('100.0000');
    await reached;
    const second = change('120.0000');
    const race = await settledOrBlocked(second);
    release();
    await Promise.all([first, second]);

    expect(race).toBe('blocked');
    // En el orden en que terminaron: cada "antes" es el "después" del anterior.
    expect(events.map((e) => [e.before.price, e.after.price])).toEqual([
      [null, '100.0000'],
      ['100.0000', '120.0000'],
    ]);
    const current = await service.currentPrices(rw.db, ids.org, [ids.product]);
    expect(current.get(ids.product)).toBe('120.0000');
  });
});
