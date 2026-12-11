import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Database } from '@sisrep/db';
import { type CatalogSearchQuery, roundDecimalHalfUp } from '@sisrep/shared';
import { type SQL, sql } from 'drizzle-orm';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { type PermissionSubject, PermissionService } from '../../access/index.js';
import { StockService } from '../../inventory/index.js';
import { PricingService } from '../../pricing/index.js';

// Buscador del catálogo (CLAUDE.md §7, ADR-027 §8, docs/rendimiento-buscador.md). Un solo cuadro:
// - Si el texto tiene un dígito, primero se prueba como código normalizado: el código completo es
//   exacto y el prefijo es parcial. Sin coincidencias de código, se busca como texto.
// - Texto: exactas (todas las palabras, sin tildes ni terminaciones) y, debajo, hasta 10 parciales
//   (cada palabra de 3 letras o más parecida a una del nombre). Las parciales solo en la primera
//   página y no cuentan en las facetas. Una sola lectura de las exactas (CTE MATERIALIZED).
// - Stock, precio y equivalencias solo de las filas de la página (condición 2 del documento).
//
// [SUPUESTO MW-1] El cursor es el desplazamiento dentro de las exactas: un producto que se agrega
// entre dos páginas puede correr una fila. El buscador no promete un orden estable entre páginas.
// [SUPUESTO MW-2] La ubicación de otra sucursal solo se ve con stock.ver en ella o con
// stock.ver_ubicacion_otras en la sucursal activa; la cantidad, con stock.ver_otras_sucursales.
// [SUPUESTO MW-3] `margin` viaja nulo: el costo es por sucursal y la fórmula vive en ventas; se
// llena cuando el servicio de precios la exponga. `realCost` es el promedio de la sucursal activa.

export const SEARCH_LIMIT_DEFAULT = 20;
export const PARTIAL_LIMIT = 10;
const WORD_SIMILARITY_THRESHOLD = 0.3;
const MIN_FUZZY_WORD_LENGTH = 3;

export interface SearchViewer {
  account: PermissionSubject;
  activeBranchId: string | null;
  withCost: boolean;
}

type ProductRow = {
  id: string;
  sku: string;
  name: string;
  brand_id: string | null;
  brand_name: string | null;
  category_id: string | null;
  category_name: string | null;
  status: 'ACTIVE' | 'DISCONTINUED';
  price_status: 'PRICE_PENDING' | 'SELLABLE';
  attributes: Record<string, string | number | boolean>;
  has_equivalents: boolean;
  // Texto ISO (to_json): igual por las dos vías, la directa y la de row_to_json.
  created_at: string;
  created_by_name: string | null;
  compatibility_notes: string | null;
  compatible: boolean | null;
};

type MatchRow = ProductRow & {
  partial: boolean;
  code_type: string | null;
  code: string | null;
};

export interface BranchStockView {
  branchId: string;
  branchName: string;
  quantity: string;
  location: string | null;
}

export interface ProductItemView {
  id: string;
  sku: string;
  name: string;
  brand: { id: string; name: string } | null;
  category: { id: string; name: string } | null;
  status: 'ACTIVE' | 'DISCONTINUED';
  priceStatus: 'PRICE_PENDING' | 'SELLABLE';
  price: string | null;
  matchedCode: { type: string; code: string } | null;
  compatibility: { status: 'COMPATIBLE' | 'NOT_LISTED' | 'NOT_EVALUATED'; notes: string | null };
  stock: BranchStockView[];
  hasEquivalents: boolean;
  attributes: Record<string, string | number | boolean>;
  createdAt: string;
  createdBy: string | null;
  realCost?: string | null;
  margin?: string | null;
}

export const invalidSearchCursor = () =>
  new PublicHttpError(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'INVALID_CURSOR',
    'El cursor no es válido: vuelva a buscar desde la primera página.',
  );

export function encodeSearchCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset }), 'utf8').toString('base64url');
}

/** El desplazamiento del cursor, o null si no tiene la forma esperada. */
export function decodeSearchCursor(text: string): number | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
    const offset = (parsed as { o?: unknown } | null)?.o;
    return Number.isSafeInteger(offset) && (offset as number) > 0 ? (offset as number) : null;
  } catch {
    return null;
  }
}

/** Texto en minúsculas, sin tildes ni signos: palabras separadas por un espacio. */
export function foldSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const YEAR_WORD = /^(19|20)\d{2}$/;

/** Arreglo literal de PostgreSQL para ids que vienen de la base o de un uuid ya validado. */
const pgUuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`;

/** Vehículo reconocido en el texto (PD-15): sus rangos, el año y el resto del texto. */
export interface DetectedVehicle {
  make: string;
  model: string;
  year: number | null;
  vehicleIds: string[];
  rest: string;
}

/**
 * Quita del texto (ya plegado) el modelo, la marca y el año. Puro: la base solo dice qué modelos
 * existen.
 */
export function restWithoutVehicle(
  folded: string,
  vehicle: { make: string; model: string },
  year: number | null,
): string {
  const words = folded.split(' ').filter(Boolean);
  const model = foldSearchText(vehicle.model).split(' ');
  const make = new Set(foldSearchText(vehicle.make).split(' '));
  const at = words.findIndex((_, i) => model.every((m, j) => words[i + j] === m));
  const kept = words.filter(
    (word, i) =>
      !(at >= 0 && i >= at && i < at + model.length) &&
      !make.has(word) &&
      !(year !== null && word === String(year)),
  );
  return kept.join(' ');
}

export function fuzzyWords(term: string): string[] {
  const words = term
    .trim()
    .split(/\s+/)
    .filter((word) => word.length >= MIN_FUZZY_WORD_LENGTH);
  return words.length > 0 ? words : [term.trim()];
}

const PRODUCT_COLUMNS = sql`
  p.id, p.sku, p.name, p.status, p.price_status, p.attributes,
  p.brand_id, b.name as brand_name, p.category_id, c.name as category_name,
  to_json(p.created_at) #>> '{}' as created_at, u.username as created_by_name,
  exists (select 1 from product_equivalence_view ev
          where ev.organization_id = p.organization_id and ev.product_id = p.id) as has_equivalents`;
const PRODUCT_JOINS = sql`
  left join brand b on b.id = p.brand_id
  left join category c on c.id = p.category_id
  left join app_user u on u.id = p.created_by`;

@Injectable()
export class SearchService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly stock: StockService,
    private readonly pricing: PricingService,
    private readonly permissions: PermissionService,
  ) {}

  async search(organizationId: string, viewer: SearchViewer, query: CatalogSearchQuery) {
    const limit = query.limit ?? SEARCH_LIMIT_DEFAULT;
    const offset = query.cursor === undefined ? 0 : decodeSearchCursor(query.cursor);
    if (offset === null) throw invalidSearchCursor();
    // PD-15: sin un vehículo elegido, se busca uno conocido dentro del texto («corolla 2010 ...»).
    const detected = query.vehicleId ? null : await this.detectVehicle(organizationId, query.q);
    const fitting = query.vehicleId
      ? { vehicleIds: [query.vehicleId], year: query.year ?? null }
      : detected
        ? { vehicleIds: detected.vehicleIds, year: detected.year }
        : null;
    const compat = this.compatibilityColumns(fitting);
    const detectedVehicle = detected
      ? { make: detected.make, model: detected.model, year: detected.year }
      : null;

    if (!detected && /\d/.test(query.q)) {
      const byCode = await this.byCode(organizationId, query, limit, compat, fitting);
      if (byCode.rows.length > 0) {
        return {
          view: viewView(viewer),
          items:
            query.facets === 'only'
              ? []
              : withMatch(
                  byCode.rows,
                  await this.items(organizationId, viewer, byCode.rows, fitting !== null),
                ),
          query: {
            raw: query.q,
            mode: 'CODE' as const,
            normalizedCode: byCode.normalized,
            detectedVehicle: null,
          },
          facets: { brands: [], categories: [], attributes: [] },
          nextCursor: null,
        };
      }
    }

    const filters = this.filters(query, fitting);
    // Con un vehículo reconocido, el texto que queda es lo que se busca en el nombre.
    const text = detected ? detected.rest : query.q;
    const words = fuzzyWords(text);
    const fuzzy = sql.join(
      // Un número (medida, año, código corto) no admite «parecido»: con trigramas, «4821» se parece a
      // miles de números y el escaneo de parecidos recorre todo el catálogo. Debe estar escrito igual.
      // Los números van primero: la condición barata y selectiva se evalúa antes que <%, que cuesta unos
      // 14 µs por fila (700 ms si los trigramas devuelven todo el catálogo).
      [...words]
        .sort((a, b) => Number(/^\d+$/.test(b)) - Number(/^\d+$/.test(a)))
        .map((w) =>
          /^\d+$/.test(w)
            ? sql`p.name_search like ${`%${w}%`}`
            : sql`lower(immutable_unaccent(${w}::text)) <% p.name_search`,
        ),
      sql` and `,
    );
    const textQuery = sql`plainto_tsquery('spanish', immutable_unaccent(${text}))`;
    const trigram = sql`word_similarity(lower(immutable_unaccent(${text})), p.name_search)`;
    // Solo el vehículo («corolla 2010»): todo lo compatible, sin condición de texto ni parciales.
    const onlyVehicle = text.trim() === '';
    const matchesText = onlyVehicle ? sql`` : sql`and p.name_tsv @@ ${textQuery}`;
    const score = onlyVehicle
      ? sql`0::real`
      : // Los exactos ya coinciden por texto completo: se ordenan por ts_rank. word_similarity sobre decenas de
        // miles de coincidencias costaba ~200 ms; queda solo para los parciales, que son pocos (PARTIAL_LIMIT).
        sql`ts_rank(p.name_tsv, ${textQuery})`;
    // facets=none|only (ver el contrato): con 50.000 coincidencias las facetas son casi la mitad del trabajo.
    const mode = query.facets ?? 'include';
    const wantItems = mode !== 'only';
    const wantFacets = mode !== 'none';
    // La organización se compara como texto a propósito: con el índice (organization_id, …) a la vista el
    // planificador recorría todo el catálogo de la organización en vez de usar los índices GIN de texto y
    // trigramas (400 ms con 50.000 productos). Hoy hay una sola organización; el filtro sigue siendo exacto.
    // «No es exacto» (la misma condición del CTE exact) va antes que <%, que cuesta unos 14 µs por fila: un
    // anti-join contra exact obligaba a evaluar <% en todas las filas.
    const partials =
      wantItems && offset === 0 && !onlyVehicle
        ? sql`union all (
            select p.id, ${trigram} as score, true as partial from product p
            where p.organization_id::text = ${organizationId}::text and p.status = 'ACTIVE'
              ${filters} and not (p.name_tsv @@ ${textQuery}) and ${fuzzy}
            order by score desc, p.id
            limit ${PARTIAL_LIMIT})`
        : sql``;

    const result = await this.db.transaction(async (tx) => {
      // Umbral por palabra de <% (BUS-02): con 0,4, "bugia platino" deja de encontrar "Bujía".
      await tx.execute(
        sql.raw(`set local pg_trgm.word_similarity_threshold = ${WORD_SIMILARITY_THRESHOLD}`),
      );
      return tx.execute<{
        items: (MatchRow & { score: number })[] | null;
        facets: Facets | null;
      }>(sql`
        with exact as materialized (
          select p.id, ${wantFacets ? sql`p.brand_id, p.category_id, p.attributes,` : sql``}
                 ${score} as score
          from product p
          where p.organization_id::text = ${organizationId}::text and p.status = 'ACTIVE'
            ${matchesText} ${filters}
        ),
        page as (
          (select id, score, false as partial from exact order by score desc, id
           limit ${limit + 1} offset ${offset})
          ${partials}
        )
        select
          ${
            wantItems
              ? sql`(select json_agg(row_to_json(x)) from (
             select ${PRODUCT_COLUMNS}, m.score, m.partial, null as code_type, null as code,
                    ${compat.columns}
             from page m join product p on p.id = m.id ${PRODUCT_JOINS}
             order by m.partial, m.score desc, m.id) x)`
              : sql`null::json`
          } as items,
          ${
            wantFacets
              ? sql`(select json_build_object(
             'brands', coalesce((select json_agg(json_build_object('id', b.id, 'name', b.name, 'count', f.n)
                                 order by f.n desc, b.name)
                        from (select brand_id, count(*)::int as n from exact
                              where brand_id is not null group by brand_id order by n desc limit 30) f
                        join brand b on b.id = f.brand_id), '[]'::json),
             'categories', coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name, 'count', f.n)
                                     order by f.n desc, c.name)
                        from (select category_id, count(*)::int as n from exact
                              where category_id is not null group by category_id order by n desc limit 30) f
                        join category c on c.id = f.category_id), '[]'::json),
             'attributes', coalesce((
               select json_agg(json_build_object('key', d.key, 'label', d.label, 'values', v.vals)
                               order by d.label, d.key)
               from attribute_definition d
               cross join lateral (
                 select json_agg(json_build_object('value', t.val, 'count', t.n)
                                 order by t.n desc, t.val::text) as vals
                 from (select e.attributes -> d.key as val, count(*)::int as n
                       from exact e where jsonb_exists(e.attributes, d.key)
                       group by 1 order by n desc, (e.attributes -> d.key)::text limit 30) t) v
               where d.organization_id = ${organizationId} and d.filterable and v.vals is not null
             ), '[]'::json)))`
              : sql`null::json`
          } as facets
      `);
    });
    const row = result.rows[0]!;
    const all = row.items ?? [];
    const exact = all.filter((r) => !r.partial);
    const more = exact.length > limit;
    const rows = [...exact.slice(0, limit), ...all.filter((r) => r.partial)];
    return {
      view: viewView(viewer),
      items:
        rows.length === 0
          ? []
          : withMatch(rows, await this.items(organizationId, viewer, rows, fitting !== null)),
      query: { raw: query.q, mode: 'TEXT' as const, normalizedCode: null, detectedVehicle },
      facets: row.facets ?? { brands: [], categories: [], attributes: [] },
      nextCursor: more ? encodeSearchCursor(offset + limit) : null,
    };
  }

  /** Equivalentes directos, primero los IDENTICAL (F4). Sin transitividad (ADR-027 §5). */
  async equivalents(organizationId: string, viewer: SearchViewer, productId: string) {
    const exists = await this.db.execute<{ id: string }>(
      sql`select id from product where organization_id = ${organizationId} and id = ${productId}`,
    );
    if (exists.rows.length === 0) throw new NotFoundException();
    const result = await this.db.execute<
      MatchRow & { equivalence_type: 'IDENTICAL' | 'ALTERNATIVE'; equivalence_notes: string | null }
    >(sql`
      select ${PRODUCT_COLUMNS}, false as partial, null as code_type, null as code,
             null::boolean as compatible, null::text as compatibility_notes,
             v.type as equivalence_type, v.notes as equivalence_notes
      from product_equivalence_view v
      join product p on p.id = v.equivalent_id ${PRODUCT_JOINS}
      where v.organization_id = ${organizationId} and v.product_id = ${productId}
      order by (v.type = 'IDENTICAL') desc, p.name, p.id`);
    const items = await this.items(organizationId, viewer, result.rows);
    return {
      view: viewView(viewer),
      items: items.map((item, i) => ({
        ...item,
        equivalenceType: result.rows[i]!.equivalence_type,
        equivalenceNotes: result.rows[i]!.equivalence_notes,
      })),
    };
  }

  private async byCode(
    organizationId: string,
    query: CatalogSearchQuery,
    limit: number,
    compat: { columns: SQL },
    fitting: { vehicleIds: string[]; year: number | null } | null,
  ): Promise<{ rows: MatchRow[]; normalized: string }> {
    const result = await this.db.execute<MatchRow & { normalized: string }>(sql`
      with codes as (
        select distinct on (c.product_id) c.product_id, c.type, c.code,
               c.normalized_code = normalize_code(${query.q}) as is_exact, c.normalized_code
        from product_code c
        where c.organization_id = ${organizationId}
          and c.normalized_code like normalize_code(${query.q}) || '%'
        order by c.product_id, (c.normalized_code = normalize_code(${query.q})) desc, c.normalized_code
      )
      select ${PRODUCT_COLUMNS}, not m.is_exact as partial, m.type as code_type, m.code,
             normalize_code(${query.q}) as normalized, ${compat.columns}
      from codes m join product p on p.id = m.product_id ${PRODUCT_JOINS}
      where true ${this.filters(query, fitting)}
      order by m.is_exact desc, m.normalized_code, p.id
      limit ${limit}`);
    const normalized = result.rows[0]?.normalized ?? '';
    return { rows: result.rows, normalized };
  }

  private filters(
    query: CatalogSearchQuery,
    fitting: { vehicleIds: string[]; year: number | null } | null,
  ): SQL {
    const parts: SQL[] = [];
    if (query.brandId) parts.push(sql`and p.brand_id = ${query.brandId}`);
    if (query.categoryId) parts.push(sql`and p.category_id = ${query.categoryId}`);
    for (const pair of query.attr ?? []) {
      const at = pair.indexOf(':');
      parts.push(sql`and p.attributes ->> ${pair.slice(0, at)} = ${pair.slice(at + 1)}`);
    }
    if (fitting) {
      parts.push(sql`and exists (
        select 1 from product_compatibility pc join vehicle v on v.id = pc.vehicle_id
        where pc.organization_id = p.organization_id and pc.product_id = p.id
          and pc.vehicle_id = any(${pgUuidArray(fitting.vehicleIds)}::uuid[])
          ${fitting.year === null ? sql`` : sql`and ${fitting.year}::smallint between v.year_from and v.year_to`})`);
    }
    return parts.length === 0 ? sql`` : sql.join(parts, sql` `);
  }

  // Con vehículo, todo resultado es compatible (el filtro lo exige) y trae las notas del rango que
  // corresponde (el del año, si lo hay).
  private compatibilityColumns(fitting: { vehicleIds: string[]; year: number | null } | null): {
    columns: SQL;
  } {
    if (!fitting) {
      return { columns: sql`null::boolean as compatible, null::text as compatibility_notes` };
    }
    return {
      columns: sql`true as compatible, (select pc.notes from product_compatibility pc
        join vehicle v on v.id = pc.vehicle_id
        where pc.product_id = p.id and pc.vehicle_id = any(${pgUuidArray(fitting.vehicleIds)}::uuid[])
          ${fitting.year === null ? sql`` : sql`and ${fitting.year}::smallint between v.year_from and v.year_to`}
        order by v.year_from limit 1) as compatibility_notes`,
    };
  }

  /**
   * PD-15: el modelo más largo que aparece entero en el texto, con todos sus rangos de años. Las
   * palabras de su marca y un año de 4 cifras también se reconocen. Sin modelo, nada.
   */
  private async detectVehicle(organizationId: string, q: string): Promise<DetectedVehicle | null> {
    const folded = foldSearchText(q);
    if (folded === '') return null;
    const result = await this.db.execute<{ id: string; make: string; model: string }>(sql`
      select v.id, v.make, v.model
      from vehicle v
      where v.organization_id = ${organizationId}
        and ${` ${folded} `} like '% ' || trim(regexp_replace(lower(immutable_unaccent(v.model)), '[^a-z0-9]+', ' ', 'g')) || ' %'`);
    if (result.rows.length === 0) return null;
    const keyOf = (r: { make: string; model: string }) =>
      `${foldSearchText(r.make)}|${foldSearchText(r.model)}`;
    const best = [...result.rows].sort(
      (a, b) =>
        foldSearchText(b.model).length - foldSearchText(a.model).length ||
        keyOf(a).localeCompare(keyOf(b)),
    )[0]!;
    const year = folded.split(' ').find((word) => YEAR_WORD.test(word));
    const yearNumber = year === undefined ? null : Number(year);
    return {
      make: best.make,
      model: best.model,
      year: yearNumber,
      vehicleIds: result.rows.filter((r) => keyOf(r) === keyOf(best)).map((r) => r.id),
      rest: restWithoutVehicle(folded, best, yearNumber),
    };
  }

  private async items(
    organizationId: string,
    viewer: SearchViewer,
    rows: readonly MatchRow[],
    withVehicle = false,
  ): Promise<ProductItemView[]> {
    const ids = rows.map((r) => r.id);
    const visible = await this.visibleBranches(organizationId, viewer);
    const [prices, stock] = await Promise.all([
      this.pricing.currentPrices(this.db, organizationId, ids),
      this.stock.stockOfProducts(organizationId, ids, [...visible.keys()]),
    ]);
    return rows.map((r) => {
      const own = stock.filter((s) => s.productId === r.id);
      const price = prices.get(r.id);
      const item: ProductItemView = {
        id: r.id,
        sku: r.sku,
        name: r.name,
        brand: r.brand_id ? { id: r.brand_id, name: r.brand_name! } : null,
        category: r.category_id ? { id: r.category_id, name: r.category_name! } : null,
        status: r.status,
        priceStatus: r.price_status,
        price: price === undefined ? null : roundDecimalHalfUp(price, 2),
        matchedCode: r.code_type ? { type: r.code_type, code: r.code! } : null,
        compatibility: withVehicle
          ? { status: 'COMPATIBLE', notes: r.compatibility_notes }
          : { status: 'NOT_EVALUATED', notes: null },
        stock: own.map((s) => ({
          branchId: s.branchId,
          branchName: s.branchName,
          quantity: roundDecimalHalfUp(s.quantity, 3)!,
          location: visible.get(s.branchId) ? s.location : null,
        })),
        hasEquivalents: r.has_equivalents,
        attributes: r.attributes,
        createdAt: new Date(r.created_at).toISOString(),
        createdBy: r.created_by_name,
      };
      if (viewer.withCost) {
        const active = own.find((s) => s.branchId === viewer.activeBranchId);
        const cost = active?.averageCost ?? null;
        item.realCost = cost === null ? null : roundDecimalHalfUp(cost, 6);
        item.margin = null;
      }
      return item;
    });
  }

  /** Sucursales cuyo stock se ve, y si se ve la ubicación en cada una [SUPUESTO MW-2]. */
  private async visibleBranches(
    organizationId: string,
    viewer: SearchViewer,
  ): Promise<Map<string, boolean>> {
    const { account, activeBranchId } = viewer;
    const has = (key: Parameters<PermissionService['has']>[1], branchId: string | null) =>
      branchId === null ? Promise.resolve(false) : this.permissions.has(account, key, branchId);
    const [others, otherLocations] = await Promise.all([
      has('stock.ver_otras_sucursales', activeBranchId),
      has('stock.ver_ubicacion_otras', activeBranchId),
    ]);
    const visible = new Map<string, boolean>();
    for (const b of await this.stock.activeBranches(organizationId)) {
      if (await this.permissions.has(account, 'stock.ver', b.id)) visible.set(b.id, true);
      else if (others) visible.set(b.id, otherLocations);
    }
    return visible;
  }
}

interface Facets {
  brands: { id: string; name: string; count: number }[];
  categories: { id: string; name: string; count: number }[];
  attributes: {
    key: string;
    label: string;
    values: { value: string | number | boolean; count: number }[];
  }[];
}

/** Exacta o parcial, de la fila de la que salió cada producto (ADR-027 §8). */
const withMatch = (rows: readonly MatchRow[], items: ProductItemView[]) =>
  items.map((item, i) => ({
    ...item,
    match: rows[i]!.partial ? 'PARTIAL' : 'EXACT',
  }));

const viewView = (viewer: SearchViewer): 'BASIC' | 'WITH_COST' =>
  viewer.withCost ? 'WITH_COST' : 'BASIC';
