// Carrera de cerrojos de costo en cruz (H1, docs/informes/guia-revision-74.md), contra PostgreSQL.
// Se fuerza siempre el mismo entrelazado: otra conexión tiene el cerrojo de costo del producto A; la
// operación, con líneas [B, A], arranca y queda esperando; entonces la otra conexión pide el de B.
// Con los cerrojos en orden de id (A antes que B) la operación espera en A sin tener B: la otra
// conexión obtiene B, confirma, y la operación termina. Con los cerrojos en el orden de las líneas,
// la operación tiene B y espera A, la otra tiene A y espera B: PostgreSQL corta a una con 40P01.
import type { DatabaseConnection } from '@sisrep/db';

/** Espera a que haya una sesión esperando un cerrojo (rol app_rw: ver sales.race.int.test.ts). */
export async function waitUntilBlocked(
  rw: DatabaseConnection,
  pending: Promise<unknown>,
): Promise<void> {
  let done = false;
  void pending.then(
    () => (done = true),
    () => (done = true),
  );
  for (let i = 0; i < 200; i++) {
    if (done) throw new Error('La operación terminó sin esperar el cerrojo de A');
    const { rows } = await rw.pool.query<{ waiting: string }>(
      `select count(*)::text as waiting from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`,
    );
    if (rows[0]?.waiting !== '0') return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('La operación no quedó esperando en 10 s');
}

/**
 * Corre `operation` (con líneas [B, A]) mientras otra conexión toma A y después B. Devuelve el error
 * de la otra conexión al pedir B, o `null` si lo obtuvo; la operación tiene que terminar sin error.
 */
export async function crossLockRace(
  rw: DatabaseConnection,
  branchId: string,
  productA: string,
  productB: string,
  operation: () => Promise<unknown>,
): Promise<{ otherError: unknown }> {
  const other = await rw.pool.connect();
  const lock = (productId: string) =>
    other.query('select 1 from product_cost where branch_id = $1 and product_id = $2 for update', [
      branchId,
      productId,
    ]);
  let otherError: unknown = null;
  try {
    await other.query('begin');
    await lock(productA);
    const pending = operation();
    await waitUntilBlocked(rw, pending);
    try {
      await lock(productB);
      await other.query('commit');
    } catch (error) {
      otherError = error;
      await other.query('rollback');
    }
    await pending;
  } finally {
    other.release();
  }
  return { otherError };
}

/** Dos uuid de producto con A < B, sea cual sea el orden en que se crearon. */
export function ordered(x: string, y: string): [string, string] {
  return x < y ? [x, y] : [y, x];
}
