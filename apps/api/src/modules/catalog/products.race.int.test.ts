// Dos ediciones simultáneas del mismo producto, contra PostgreSQL. La carrera se fuerza como en el
// cambio de precio: la primera toma el cerrojo del producto y se detiene justo antes de leer el
// estado "antes"; entonces entra la segunda desde otra conexión. Con el cerrojo (FOR UPDATE en
// update), la segunda espera y su "antes" en la auditoría es el "después" de la primera. Sin el
// cerrojo (mutación C-M21), la segunda termina antes y la cadena de auditoría queda cruzada.
import {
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
import { type ProductRecord, ProductsService } from './internal/products.service.js';

let tdb: TestDatabase;
let rw: DatabaseConnection;
let owner: DatabaseConnection;
const ids = { org: '', product: '' };

interface AuditedChange {
  action: string;
  before: { name?: string } | null;
  after: { name?: string } | null;
}

/** Auditoría en memoria: solo interesa qué "antes" y "después" vio cada edición. */
function memoryAudit(events: AuditedChange[]): AuditService {
  return {
    record: (_tx: unknown, event: AuditedChange) => {
      events.push(event);
      return Promise.resolve();
    },
  } as unknown as AuditService;
}

/** Detiene la primera lectura del producto hasta que el test la suelte. */
class GatedProductsService extends ProductsService {
  gate: Promise<void> | null = null;
  reachedGate: () => void = () => undefined;

  protected override async load(
    db: Database | Transaction,
    organizationId: string,
    productId: string,
  ): Promise<ProductRecord> {
    const gate = this.gate;
    this.gate = null;
    if (gate) {
      this.reachedGate();
      await gate;
    }
    return super.load(db, organizationId, productId);
  }
}

/** Espera a que la edición termine o quede esperando un cerrojo; lo que pase primero. */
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
  throw new Error('La segunda edición no terminó ni quedó bloqueada en 10 s');
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  await tdb.migrate();
  owner = createDatabase(tdb.url('app_owner'));
  rw = createDatabase(tdb.url('app_rw'), { max: 4 });
  const [org] = await owner.db
    .insert(organization)
    .values({ name: 'Carrera de ediciones' })
    .returning();
  ids.org = org!.id;
  const [prod] = await owner.db
    .insert(product)
    .values({ organizationId: ids.org, name: 'Original' })
    .returning();
  ids.product = prod!.id;
}, 600_000);

afterAll(async () => {
  await rw?.pool.end();
  await owner?.pool.end();
  await tdb?.container.stop();
});

describe('dos ediciones simultáneas del mismo producto', () => {
  it('la segunda espera a la primera y la auditoría encadena antes y después', async () => {
    const events: AuditedChange[] = [];
    const service = new GatedProductsService(rw.db, memoryAudit(events));
    let release!: () => void;
    service.gate = new Promise<void>((resolve) => (release = resolve));
    const reached = new Promise<void>((resolve) => (service.reachedGate = resolve));
    const actor = { organizationId: ids.org, canEditMargins: false };

    const first = service.update(actor, ids.product, { name: 'Primera' });
    await reached;
    const second = service.update(actor, ids.product, { name: 'Segunda' });
    const race = await settledOrBlocked(second);
    release();
    await Promise.all([first, second]);

    expect(race).toBe('blocked');
    // En el orden en que terminaron: cada "antes" es el "después" de la anterior.
    expect(
      events
        .filter((e) => e.action === 'product.updated')
        .map((e) => [e.before?.name, e.after?.name]),
    ).toEqual([
      ['Original', 'Primera'],
      ['Primera', 'Segunda'],
    ]);
    const current = await service.get(ids.org, ids.product);
    expect(current.name).toBe('Segunda');
  });
});
