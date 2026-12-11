import { SC1, SC2 } from './api-stub';

// Respuestas del buscador con la forma exacta del contrato (@sisrep/shared): el cliente las valida
// con los mismos esquemas estrictos que la API.

let seq = 0;
const uuid = () => `018f0000-0000-7000-8000-${String(++seq).padStart(12, '0')}`;

export interface ItemOptions {
  name: string;
  match?: 'EXACT' | 'PARTIAL';
  price?: string | null;
  stock?: { branch: typeof SC1; quantity: string; location: string | null }[];
  hasEquivalents?: boolean;
  realCost?: string | null;
  matchedCode?: { type: 'OEM' | 'INTERNAL'; code: string } | null;
}

export function item(options: ItemOptions) {
  const id = uuid();
  const base = {
    id,
    sku: `SIS-${String(seq).padStart(7, '0')}`,
    name: options.name,
    brand: null,
    category: null,
    status: 'ACTIVE' as const,
    priceStatus: options.price === null ? ('PRICE_PENDING' as const) : ('SELLABLE' as const),
    price: options.price === undefined ? '50.00' : options.price,
    matchedCode: options.matchedCode ?? null,
    compatibility: {
      status: 'NOT_EVALUATED' as 'COMPATIBLE' | 'NOT_LISTED' | 'NOT_EVALUATED',
      notes: null as string | null,
    },
    stock: (
      options.stock ?? [
        { branch: SC1, quantity: '5.000', location: 'A-1' },
        { branch: SC2, quantity: '0.000', location: null },
      ]
    ).map((s) => ({
      branchId: s.branch.id,
      branchName: s.branch.name,
      quantity: s.quantity,
      location: s.location,
    })),
    hasEquivalents: options.hasEquivalents ?? false,
    attributes: {},
    createdAt: '2026-11-30T14:05:00.000Z',
    createdBy: 'admin' as string | null,
  };
  return {
    ...base,
    match: options.match ?? ('EXACT' as const),
    ...(options.realCost !== undefined && { realCost: options.realCost, margin: null }),
  };
}

export type FixtureItem = ReturnType<typeof item>;

export function searchBody(items: FixtureItem[], { nextCursor = null as string | null } = {}) {
  const withCost = items.some((i) => 'realCost' in i);
  return {
    view: withCost ? 'WITH_COST' : 'BASIC',
    items,
    query: { raw: 'x', mode: 'TEXT', normalizedCode: null, detectedVehicle: null },
    facets: { brands: [], categories: [], attributes: [] },
    nextCursor,
  };
}

export function equivalentsBody(
  items: (FixtureItem & { equivalenceType: 'IDENTICAL' | 'ALTERNATIVE' })[],
) {
  return {
    view: 'BASIC',
    // Los equivalentes no traen `match`: el contrato es estricto.
    items: items.map((i) => {
      const rest: Record<string, unknown> = { ...i, equivalenceNotes: null };
      delete rest['match'];
      return rest;
    }),
  };
}
