// H6: marcas y categorías únicas sin distinguir mayúsculas, sin depender de la collation de la base.
// En una base con LC_CTYPE=C, lower('Á') no cambia: «ÁCIDO» y «ácido» eran dos marcas para PostgreSQL
// y una para el importador (toLowerCase de JavaScript). El importador la daba por nueva y al crearla
// chocaba con el índice único (500), y el alta manual admitía «Ácido» y «ácido» a la vez.
//
// Los tests locales y el contenedor de CI crean la base con una collation que sí baja las tildes, así
// que aquí la columna name pasa a COLLATE "C": lower(name) se comporta como en esa base.
import { describe, expect, it } from 'vitest';
import { requestContext } from '../../infra/http/index.js';
import { SC1, useIdorFixture } from '../../testing/idor-fixture.js';
import { csvLine, utf8 } from '../../testing/xlsx-builder.js';
import { CatalogSettingsService } from '../catalog/index.js';
import { PRODUCT_COLUMNS } from './internal/columns.js';
import { type ImportActor, ImportBatchService } from './internal/import-batch.service.js';

type Row = Partial<Record<(typeof PRODUCT_COLUMNS)[number]['key'], string | undefined>>;

const csv = (rows: Row[]) =>
  utf8(
    [
      csvLine(PRODUCT_COLUMNS.map((c) => c.header)),
      ...rows.map((r) => csvLine(PRODUCT_COLUMNS.map((c) => r[c.key] ?? ''))),
    ].join('\n'),
  );

const as = <T>(actor: ImportActor, fn: () => Promise<T>) =>
  requestContext.run(
    {
      requestId: `test-collation-${Math.random()}`,
      ip: null,
      userAgent: null,
      organizationId: actor.account.organizationId,
      actorUserId: actor.account.id,
    },
    fn,
  );

describe('H6: nombres de marca y categoría con la base en collation C', () => {
  const f = useIdorFixture();
  let service: ImportBatchService;
  let settings: CatalogSettingsService;
  let admin: ImportActor;
  let org: string;
  let brandId: string;
  let categoryId: string;

  it('prepara: la columna name en COLLATE "C", la marca «Ácido» y la categoría «Émbolos»', async () => {
    for (const table of ['brand', 'category']) {
      await f.asOwner(`alter table ${table} alter column name type text collate "C"`);
    }
    // Sin tildes que bajar, lower() en C es como en la base: comprueba que la simulación vale.
    const [probe] = await f.q<{ lowered: string }>(
      'select lower(name) as lowered from (select \'ÁCIDO\'::text collate "C" as name) x',
    );
    expect(probe!.lowered).toBe('Ácido');

    service = f.app.get(ImportBatchService);
    settings = f.app.get(CatalogSettingsService);
    const [adminRole] = await f.q<{ id: string }>("select id from role where system_key = 'ADMIN'");
    const user = await f.createUser(adminRole!.id, null);
    const [row] = await f.q<{ organization_id: string }>(
      'select organization_id from app_user where id = $1',
      [user.id],
    );
    org = row!.organization_id;
    admin = { account: { id: user.id, organizationId: org } };
    const actor = { organizationId: org, canEditMargins: false };
    brandId = (await as(admin, () => settings.createBrand(actor, 'Ácido'))).id;
    categoryId = (await as(admin, () => settings.createCategory(actor, { name: 'Émbolos' }))).id;
  });

  it('el alta manual rechaza «ácido» y «ÁCIDO» con 409: es la misma marca', async () => {
    const actor = { organizationId: org, canEditMargins: false };
    for (const name of ['ácido', 'ÁCIDO']) {
      await expect(as(admin, () => settings.createBrand(actor, name))).rejects.toMatchObject({
        status: 409,
        code: 'BRAND_EXISTS',
      });
    }
    await expect(
      as(admin, () => settings.createCategory(actor, { name: 'ÉMBOLOS' })),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('el importador reconoce «ÁCIDO» y «ÉMBOLOS» como las existentes y aplica sin crearlas', async () => {
    const batch = await as(admin, () =>
      service.dryRun(admin, {
        bytes: csv([
          {
            internalCode: 'COL-1',
            name: 'Repuesto COL-1',
            brand: 'ÁCIDO',
            category: 'ÉMBOLOS',
            location: 'col-1',
            quantity: '2',
            unitCost: '10',
            currency: 'BOB',
          },
        ]),
        fileName: 'collation.csv',
        branchId: SC1.id,
      }),
    );
    expect(batch).toMatchObject({ status: 'VALIDATED', newBrands: [], newCategories: [] });

    await as(admin, () => service.acceptLocations(admin, batch.id, ['col-1']));
    await as(admin, () =>
      service.apply(admin, batch.id, {
        acceptBrands: [],
        acceptCategories: [],
      }),
    );
    const [created] = await f.q<{ brand_id: string; category_id: string }>(
      "select brand_id, category_id from product where sku = 'COL-1'",
    );
    expect(created).toEqual({ brand_id: brandId, category_id: categoryId });
    const [brands] = await f.q<{ n: string }>(
      'select count(*)::text as n from brand where organization_id = $1',
      [org],
    );
    expect(brands!.n).toBe('1');
  });
});
