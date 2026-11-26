// Medición del importador con 50.000 filas (IMP-17): borrador (lectura, validación en seco y guardado
// por partes) y aplicación (una transacción con productos, ubicaciones y stock inicial). Solo corre con
// SISREP_PERF=1 y --silent=false (si no, Vitest no muestra los tiempos). La aplicación tiene un
// umbral: menos de 3 minutos con 50.000 filas (pedido del responsable, 2026-11-23).
import { describe, expect, it } from 'vitest';
import { requestContext } from '../../infra/http/index.js';
import { SC1, useIdorFixture } from '../../testing/idor-fixture.js';
import { csvLine, utf8 } from '../../testing/xlsx-builder.js';
import { PRODUCT_COLUMNS } from './internal/columns.js';
import { type ImportActor, ImportBatchService } from './internal/import-batch.service.js';

const ROWS = Number(process.env.SISREP_PERF_ROWS ?? 50_000);
const LOCATIONS = 200;
const APPLY_LIMIT_SECONDS = 180;

function fileWith(rows: number): Uint8Array {
  const lines = [csvLine(PRODUCT_COLUMNS.map((c) => c.header))];
  for (let i = 0; i < rows; i++) {
    const row: Record<string, string> = {
      internalCode: `PERF-${i}`,
      oem: `OEM-${i}`,
      name: `Repuesto de medición ${i}`,
      brand: `Marca ${i % 40}`,
      category: `Categoría ${i % 25}`,
      location: `P-${i % LOCATIONS}`,
      quantity: String((i % 9) + 1),
      unitCost: `${(i % 500) + 1}.25`,
      currency: 'BOB',
    };
    lines.push(csvLine(PRODUCT_COLUMNS.map((c) => row[c.key] ?? '')));
  }
  return utf8(lines.join('\n'));
}

const seconds = (start: number) => ((performance.now() - start) / 1000).toFixed(1);

describe.skipIf(!process.env.SISREP_PERF)(`importador con ${ROWS} filas`, () => {
  const f = useIdorFixture();

  it(
    'borrador y aplicación',
    async () => {
      const service = f.app.get(ImportBatchService);
      const [role] = await f.q<{ id: string }>("select id from role where system_key = 'ADMIN'");
      const user = await f.createUser(role!.id, null);
      const [org] = await f.q<{ organization_id: string }>(
        'select organization_id from app_user where id = $1',
        [user.id],
      );
      const actor: ImportActor = { account: { id: user.id, organizationId: org!.organization_id } };
      const as = <T>(fn: () => Promise<T>) =>
        requestContext.run(
          {
            requestId: 'medicion-importador',
            ip: null,
            userAgent: null,
            organizationId: actor.account.organizationId,
            actorUserId: actor.account.id,
          },
          fn,
        );

      const bytes = fileWith(ROWS);
      const t0 = performance.now();
      const batch = await as(() =>
        service.dryRun(actor, { bytes, fileName: 'medicion.csv', branchId: SC1.id }),
      );
      const draft = seconds(t0);
      expect(batch).toMatchObject({ status: 'VALIDATED', rowCount: ROWS, errorCount: 0 });

      await as(() =>
        service.acceptLocations(
          actor,
          batch.id,
          batch.newLocations.map((l) => l.name),
        ),
      );
      const t1 = performance.now();
      const applied = await as(() =>
        service.apply(actor, batch.id, {
          acceptBrands: batch.newBrands.map((b) => b.name),
          acceptCategories: batch.newCategories.map((c) => c.name),
        }),
      );
      const apply = seconds(t1);
      if (ROWS === 50_000) expect(Number(apply)).toBeLessThan(APPLY_LIMIT_SECONDS);
      expect(applied).toMatchObject({ createdProducts: ROWS, movements: ROWS });

      const [check] = await f.q<{ stock: string; total: string }>(
        `select (select sum(quantity)::text from stock_balance where branch_id = $1) as stock,
                (select sum(quantity)::text from stock_movement where branch_id = $1) as total`,
        [SC1.id],
      );
      expect(check!.stock).toBe(check!.total);
      console.info(
        `MEDICION importador: ${ROWS} filas, ${(bytes.length / 1024 / 1024).toFixed(1)} MB; ` +
          `borrador ${draft} s; aplicación ${apply} s`,
      );
    },
    3 * 60 * 60 * 1000,
  );
});
