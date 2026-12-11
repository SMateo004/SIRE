import { z } from 'zod';

// Contrato del buscador (CLAUDE.md §7, BUS-01..06, ADR-027). La API lo usa tal cual y
// docs/api/buscador.openapi.json se genera desde aquí (ADR-002).

// Dinero y cantidades viajan como string (ADR-004).
const money = z.string().regex(/^\d+\.\d{2}$/);
const unitCost = z.string().regex(/^\d+\.\d{6}$/);
const margin = z.string().regex(/^-?\d+\.\d{4}$/);
const quantity = z.string().regex(/^-?\d+\.\d{3}$/);

const digitsToNumber = (pattern: RegExp) => z.string().regex(pattern).transform(Number);

export const PRODUCT_CODE_TYPES = ['INTERNAL', 'OEM', 'SUPPLIER', 'EAN', 'OTHER'] as const;
export const EQUIVALENCE_TYPES = ['IDENTICAL', 'ALTERNATIVE'] as const;

export const catalogSearchQuery = z.strictObject({
  q: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe('Código, nombre o vehículo en un solo cuadro. Ej.: "corolla 2010 filtro aceite".'),
  brandId: z.uuid().optional(),
  categoryId: z.uuid().optional(),
  vehicleId: z.uuid().optional(),
  year: digitsToNumber(/^(19|20)\d{2}$/)
    .optional()
    .describe('Filtra por el rango de años del vehículo.'),
  attr: z
    .array(z.string().regex(/^[a-z][a-z0-9_]{0,62}:.{1,100}$/))
    .max(10)
    .optional()
    .describe(
      'Atributos filtrables, como clave:valor. Se repite el parámetro; se combinan con AND.',
    ),
  cursor: z.string().min(1).max(512).optional().describe('Valor opaco de nextCursor.'),
  facets: z
    .enum(['include', 'none', 'only'])
    .optional()
    .describe(
      'include (por defecto): resultados y facetas. none: solo resultados. only: solo facetas (items vacío). ' +
        'Con 50.000 coincidencias las facetas pesan casi la mitad: la pantalla pide primero los resultados y ' +
        'después las facetas.',
    ),
  limit: digitsToNumber(/^([1-9]|[1-4]\d|50)$/)
    .optional()
    .describe('De 1 a 50. Por defecto, 20.'),
});
export type CatalogSearchQuery = z.infer<typeof catalogSearchQuery>;

export const productEquivalentsParams = z.strictObject({ id: z.uuid() });

const reference = z.strictObject({ id: z.uuid(), name: z.string() });

const branchStock = z.strictObject({
  branchId: z.uuid(),
  branchName: z.string(),
  quantity,
  location: z
    .string()
    .nullable()
    .describe(
      'Ubicación física. Nula en sucursales ajenas sin permiso: el empleado solo ve cantidad.',
    ),
});

const compatibility = z.strictObject({
  status: z
    .enum(['COMPATIBLE', 'NOT_LISTED', 'NOT_EVALUATED'])
    .describe(
      'NOT_EVALUATED: la búsqueda no indicó vehículo. NOT_LISTED: no hay registro para ese vehículo.',
    ),
  notes: z.string().nullable(),
});

// Cada campo con costo vive solo en la variante WITH_COST. Los objetos son estrictos: la variante
// BASIC no puede traer costo ni margen.
const basicItemFields = {
  id: z.uuid(),
  sku: z.string(),
  name: z.string(),
  brand: reference.nullable(),
  category: reference.nullable(),
  status: z.enum(['ACTIVE', 'DISCONTINUED']),
  priceStatus: z
    .enum(['PRICE_PENDING', 'SELLABLE'])
    .describe('PRICE_PENDING: aparece en la búsqueda, pero no se puede vender (F13).'),
  price: money.nullable().describe('En BOB. Nulo mientras no haya precio aprobado.'),
  matchedCode: z
    .strictObject({ type: z.enum(PRODUCT_CODE_TYPES), code: z.string() })
    .nullable()
    .describe('Código que originó el resultado, si la búsqueda fue por código.'),
  compatibility,
  stock: z.array(branchStock),
  hasEquivalents: z.boolean(),
  attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  createdAt: z.iso.datetime().describe('Fecha de alta del producto.'),
  createdBy: z
    .string()
    .nullable()
    .describe('Usuario que dio de alta el producto; nulo si no hay registro.'),
};

const costFields = {
  realCost: unitCost.nullable().describe('Costo real en BOB. Requiere producto.ver_costo.'),
  margin: margin
    .nullable()
    .describe('Fracción del precio según ADR-015. Requiere producto.ver_costo.'),
};

// Exactas: todas las palabras, o el código completo. Parciales: parecidas por palabra, o el código por
// prefijo; van debajo de las exactas (ADR-027 §8). Los equivalentes no llevan este campo.
const matchField = {
  match: z.enum(['EXACT', 'PARTIAL']).describe('PARTIAL: va debajo de las exactas (ADR-027 §8).'),
};

const productItemBasic = z.strictObject(basicItemFields);
const productItemWithCost = z.strictObject({ ...basicItemFields, ...costFields });
export const catalogSearchItemBasic = productItemBasic.extend(matchField);
export const catalogSearchItemWithCost = productItemWithCost.extend(matchField);

const facetValue = z.strictObject({ id: z.uuid(), name: z.string(), count: z.number().int() });
const facets = z.strictObject({
  brands: z.array(facetValue),
  categories: z.array(facetValue),
  attributes: z.array(
    z.strictObject({
      key: z.string(),
      label: z.string(),
      values: z.array(
        z.strictObject({
          value: z.union([z.string(), z.number(), z.boolean()]),
          count: z.number().int(),
        }),
      ),
    }),
  ),
});

const interpretedQuery = z.strictObject({
  raw: z.string(),
  mode: z.enum(['CODE', 'TEXT']),
  normalizedCode: z.string().nullable(),
  detectedVehicle: z
    .strictObject({ make: z.string(), model: z.string(), year: z.number().int().nullable() })
    .nullable(),
});

const searchFields = { query: interpretedQuery, facets, nextCursor: z.string().nullable() };

export const catalogSearchResponseBasic = z.strictObject({
  view: z.literal('BASIC'),
  items: z.array(catalogSearchItemBasic),
  ...searchFields,
});
export const catalogSearchResponseWithCost = z.strictObject({
  view: z.literal('WITH_COST'),
  items: z.array(catalogSearchItemWithCost),
  ...searchFields,
});
export const catalogSearchResponse = z.discriminatedUnion('view', [
  catalogSearchResponseBasic,
  catalogSearchResponseWithCost,
]);
export type CatalogSearchResponse = z.infer<typeof catalogSearchResponse>;

const equivalenceFields = {
  equivalenceType: z.enum(EQUIVALENCE_TYPES),
  equivalenceNotes: z.string().nullable(),
};

export const productEquivalentsResponse = z.discriminatedUnion('view', [
  z.strictObject({
    view: z.literal('BASIC'),
    items: z.array(productItemBasic.extend(equivalenceFields)),
  }),
  z.strictObject({
    view: z.literal('WITH_COST'),
    items: z.array(productItemWithCost.extend(equivalenceFields)),
  }),
]);
export type ProductEquivalentsResponse = z.infer<typeof productEquivalentsResponse>;
