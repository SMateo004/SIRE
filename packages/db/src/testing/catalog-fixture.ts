import type pg from 'pg';

// Catálogo ficticio y determinista para pruebas: la misma semilla da los mismos datos. Solo para
// bases de prueba. Las marcas de repuestos y todos los códigos son inventados; los vehículos usan
// marcas y modelos reales porque son el vocabulario que escribe el vendedor.

export const FIXTURE_SEED = 20261108;
export const DEFAULT_PRODUCT_COUNT = 5000;

type Rng = () => number;

// mulberry32: suficiente para datos de prueba y reproducible en cualquier plataforma.
export function createRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const int = (r: Rng, min: number, max: number) => min + Math.floor(r() * (max - min + 1));
const pick = <T>(r: Rng, items: readonly T[]): T => items[Math.floor(r() * items.length)]!;
const digits = (r: Rng, n: number) =>
  Array.from({ length: n }, () => String(int(r, 0, 9))).join('');
const letters = (r: Rng, n: number) =>
  Array.from({ length: n }, () => pick(r, 'ABCDEFGHJKLMNPRSTUVWXYZ'.split(''))).join('');

function uuidFrom(r: Rng): string {
  const hex = Array.from({ length: 32 }, () => int(r, 0, 15).toString(16));
  hex[12] = '4';
  hex[16] = '8';
  const s = hex.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

const PART_BRANDS = [
  'Kordavex',
  'Andimotor',
  'Tarquix',
  'Volcarén',
  'Sierrafil',
  'Mokarent',
  'Brenzano',
  'Illimatec',
  'Nevaduro',
  'Quimsaparts',
  'Rutazul',
  'Cordiltrak',
  'Pampaflex',
  'Oruvolt',
  'Sajamex',
  'Yungaline',
] as const;

interface Family {
  name: string;
  category: string;
  qualifiers: readonly string[];
  attributes: (r: Rng) => Record<string, string | number | boolean>;
}

const SIDE = ['Izquierdo', 'Derecho'] as const;
const AXLE = ['Delantero', 'Trasero'] as const;

const FAMILIES: readonly Family[] = [
  {
    name: 'Filtro de aceite',
    category: 'Filtros',
    qualifiers: ['sellado', 'de cartucho', 'alta eficiencia'],
    attributes: (r) => ({ rosca_mm: pick(r, [18, 20, 22]), altura_mm: int(r, 60, 140) }),
  },
  {
    name: 'Filtro de aire',
    category: 'Filtros',
    qualifiers: ['de panel', 'cónico', 'reforzado'],
    attributes: (r) => ({ altura_mm: int(r, 30, 90) }),
  },
  {
    name: 'Filtro de combustible',
    category: 'Filtros',
    qualifiers: ['en línea', 'diésel', 'con sensor'],
    attributes: (r) => ({ altura_mm: int(r, 70, 180) }),
  },
  {
    name: 'Filtro de habitáculo',
    category: 'Filtros',
    qualifiers: ['con carbón activado', 'antipolen'],
    attributes: (r) => ({ altura_mm: int(r, 15, 40) }),
  },
  {
    name: 'Pastilla de freno',
    category: 'Frenos',
    qualifiers: ['cerámica', 'semimetálica', 'con sensor de desgaste'],
    attributes: (r) => ({ eje: pick(r, AXLE), material: pick(r, ['Cerámica', 'Semimetálica']) }),
  },
  {
    name: 'Disco de freno',
    category: 'Frenos',
    qualifiers: ['ventilado', 'sólido', 'ranurado'],
    attributes: (r) => ({ eje: pick(r, AXLE), diametro_mm: int(r, 240, 330) }),
  },
  {
    name: 'Zapata de freno',
    category: 'Frenos',
    qualifiers: ['con resortes', 'estándar'],
    attributes: (r) => ({ diametro_mm: int(r, 180, 260) }),
  },
  {
    name: 'Cilindro maestro de freno',
    category: 'Frenos',
    qualifiers: ['con depósito', 'sin depósito'],
    attributes: () => ({ eje: 'Delantero' }),
  },
  {
    name: 'Bujía de encendido',
    category: 'Encendido',
    qualifiers: ['de iridio', 'de platino', 'de níquel'],
    attributes: (r) => ({ rosca_mm: pick(r, [12, 14]), material: pick(r, ['Iridio', 'Platino']) }),
  },
  {
    name: 'Bobina de encendido',
    category: 'Encendido',
    qualifiers: ['tipo lápiz', 'de bloque'],
    attributes: (r) => ({ voltaje: pick(r, [12, 24]) }),
  },
  {
    name: 'Amortiguador',
    category: 'Suspensión',
    qualifiers: ['a gas', 'hidráulico'],
    attributes: (r) => ({ eje: pick(r, AXLE), lado: pick(r, SIDE) }),
  },
  {
    name: 'Rótula de suspensión',
    category: 'Suspensión',
    qualifiers: ['inferior', 'superior'],
    attributes: (r) => ({ lado: pick(r, SIDE) }),
  },
  {
    name: 'Terminal de dirección',
    category: 'Dirección',
    qualifiers: ['exterior', 'interior'],
    attributes: (r) => ({ lado: pick(r, SIDE) }),
  },
  {
    name: 'Bieleta de barra estabilizadora',
    category: 'Suspensión',
    qualifiers: ['reforzada', 'estándar'],
    attributes: (r) => ({ eje: pick(r, AXLE) }),
  },
  {
    name: 'Buje de suspensión',
    category: 'Suspensión',
    qualifiers: ['de poliuretano', 'de goma'],
    attributes: (r) => ({ eje: pick(r, AXLE) }),
  },
  {
    name: 'Correa de distribución',
    category: 'Motor',
    qualifiers: ['dentada', 'con tensor'],
    attributes: (r) => ({ dientes: int(r, 90, 160) }),
  },
  {
    name: 'Correa de accesorios',
    category: 'Motor',
    qualifiers: ['acanalada', 'en V'],
    attributes: (r) => ({ largo_mm: int(r, 700, 2400) }),
  },
  {
    name: 'Bomba de agua',
    category: 'Refrigeración',
    qualifiers: ['con empaque', 'con polea'],
    attributes: (r) => ({ material: pick(r, ['Aluminio', 'Hierro']) }),
  },
  {
    name: 'Radiador',
    category: 'Refrigeración',
    qualifiers: ['de aluminio', 'de cobre'],
    attributes: (r) => ({ transmision: pick(r, ['Mecánica', 'Automática']) }),
  },
  {
    name: 'Termostato',
    category: 'Refrigeración',
    qualifiers: ['con carcasa', 'sin carcasa'],
    attributes: (r) => ({ temperatura_c: pick(r, [76, 82, 88]) }),
  },
  {
    name: 'Bomba de combustible',
    category: 'Combustible',
    qualifiers: ['eléctrica', 'sumergible'],
    attributes: (r) => ({ voltaje: pick(r, [12, 24]) }),
  },
  {
    name: 'Inyector de combustible',
    category: 'Combustible',
    qualifiers: ['multipunto', 'common rail'],
    attributes: (r) => ({ orificios: pick(r, [4, 6, 8]) }),
  },
  {
    name: 'Sensor de oxígeno',
    category: 'Eléctrico',
    qualifiers: ['de cuatro cables', 'de banda ancha'],
    attributes: (r) => ({ cables: pick(r, [1, 3, 4]) }),
  },
  {
    name: 'Sensor de cigüeñal',
    category: 'Eléctrico',
    qualifiers: ['inductivo', 'de efecto Hall'],
    attributes: (r) => ({ cables: pick(r, [2, 3]) }),
  },
  {
    name: 'Alternador',
    category: 'Eléctrico',
    qualifiers: ['remanufacturado', 'nuevo'],
    attributes: (r) => ({ amperaje: pick(r, [70, 90, 120]), voltaje: 12 }),
  },
  {
    name: 'Motor de arranque',
    category: 'Eléctrico',
    qualifiers: ['remanufacturado', 'nuevo'],
    attributes: (r) => ({ voltaje: pick(r, [12, 24]) }),
  },
  {
    name: 'Kit de embrague',
    category: 'Transmisión',
    qualifiers: ['de tres piezas', 'reforzado'],
    attributes: (r) => ({ diametro_mm: int(r, 190, 280) }),
  },
  {
    name: 'Junta homocinética',
    category: 'Transmisión',
    qualifiers: ['exterior', 'interior'],
    attributes: (r) => ({ estrias: int(r, 22, 34), lado: pick(r, SIDE) }),
  },
  {
    name: 'Rodamiento de rueda',
    category: 'Transmisión',
    qualifiers: ['con cubo', 'sellado'],
    attributes: (r) => ({ eje: pick(r, AXLE) }),
  },
  {
    name: 'Empaque de culata',
    category: 'Motor',
    qualifiers: ['multicapa', 'de grafito'],
    attributes: (r) => ({ espesor_mm: pick(r, [1, 2]) }),
  },
  {
    name: 'Soporte de motor',
    category: 'Motor',
    qualifiers: ['hidráulico', 'de goma'],
    attributes: (r) => ({ lado: pick(r, SIDE) }),
  },
  {
    name: 'Faro delantero',
    category: 'Carrocería',
    qualifiers: ['halógeno', 'con regulación eléctrica'],
    attributes: (r) => ({ lado: pick(r, SIDE) }),
  },
  {
    name: 'Espejo retrovisor',
    category: 'Carrocería',
    qualifiers: ['eléctrico', 'manual'],
    attributes: (r) => ({ lado: pick(r, SIDE) }),
  },
  {
    name: 'Plumilla limpiaparabrisas',
    category: 'Carrocería',
    qualifiers: ['de silicona', 'convencional'],
    attributes: (r) => ({ largo_mm: int(r, 350, 650) }),
  },
];

const VEHICLE_MODELS: readonly {
  make: string;
  model: string;
  generations: readonly (readonly [string, number, number])[];
}[] = [
  {
    make: 'Toyota',
    model: 'Corolla',
    generations: [
      ['E110', 1997, 2002],
      ['E120', 2003, 2008],
      ['E140', 2009, 2013],
      ['E170', 2014, 2019],
    ],
  },
  {
    make: 'Toyota',
    model: 'Hilux',
    generations: [
      ['AN10', 2005, 2015],
      ['AN120', 2016, 2024],
    ],
  },
  {
    make: 'Toyota',
    model: 'RAV4',
    generations: [
      ['XA30', 2006, 2012],
      ['XA40', 2013, 2018],
    ],
  },
  {
    make: 'Toyota',
    model: 'Yaris',
    generations: [
      ['XP90', 2006, 2011],
      ['XP130', 2012, 2019],
    ],
  },
  {
    make: 'Nissan',
    model: 'Sentra',
    generations: [
      ['B15', 2000, 2006],
      ['B16', 2007, 2012],
    ],
  },
  {
    make: 'Nissan',
    model: 'Frontier',
    generations: [
      ['D22', 1998, 2008],
      ['D40', 2005, 2014],
      ['D23', 2015, 2024],
    ],
  },
  {
    make: 'Suzuki',
    model: 'Vitara',
    generations: [
      ['ET', 1989, 1998],
      ['JT', 2005, 2015],
    ],
  },
  {
    make: 'Suzuki',
    model: 'Swift',
    generations: [
      ['RS', 2005, 2010],
      ['AZ', 2011, 2017],
    ],
  },
  {
    make: 'Hyundai',
    model: 'Accent',
    generations: [
      ['MC', 2006, 2011],
      ['RB', 2012, 2018],
    ],
  },
  {
    make: 'Hyundai',
    model: 'Tucson',
    generations: [
      ['JM', 2004, 2009],
      ['LM', 2010, 2015],
    ],
  },
  {
    make: 'Kia',
    model: 'Sportage',
    generations: [
      ['KM', 2005, 2010],
      ['SL', 2011, 2015],
    ],
  },
  {
    make: 'Mitsubishi',
    model: 'L200',
    generations: [
      ['KB4', 2006, 2015],
      ['KK', 2016, 2023],
    ],
  },
  {
    make: 'Volkswagen',
    model: 'Gol',
    generations: [
      ['G4', 2006, 2013],
      ['G6', 2013, 2019],
    ],
  },
  {
    make: 'Chevrolet',
    model: 'Spark',
    generations: [
      ['M200', 2005, 2010],
      ['M300', 2011, 2015],
    ],
  },
];

const ENGINES = [
  ['1.5 16V', 'Gasolina'],
  ['1.8 16V', 'Gasolina'],
  ['2.5 TD', 'Diésel'],
  ['1.6 GNV', 'GNV'],
] as const;

// Formas parecidas a las de los catálogos reales, con valores al azar. No se cotejan contra
// catálogos de fabricantes: un valor podría coincidir por azar con un código real.
const OEM_SHAPES: readonly ((r: Rng) => string)[] = [
  (r) => `${digits(r, 5)}-${letters(r, 2)}${digits(r, 3)}`,
  (r) => `${digits(r, 2)}-${digits(r, 4)}${letters(r, 1)}`,
  (r) => `${digits(r, 1)} ${digits(r, 3)}-${letters(r, 2)} ${digits(r, 4)}`,
  (r) => `${letters(r, 2)}${digits(r, 2)}.${digits(r, 4)}.${digits(r, 2)}`,
  (r) => `${digits(r, 3)}/${digits(r, 5)}`,
];

const SUPPLIER_SHAPES: readonly ((r: Rng) => string)[] = [
  (r) => `PRV-${letters(r, 3)}-${digits(r, 5)}`,
  (r) => `${letters(r, 2)} ${digits(r, 4)}/${digits(r, 1)}`,
  (r) => `${letters(r, 4)}${digits(r, 6)}`,
];

// Prefijo GS1 200: reservado para uso interno, no identifica productos reales.
function fictionalEan(index: number): string {
  const body = `200${String(index).padStart(9, '0')}`;
  const sum = [...body].reduce((acc, d, i) => acc + Number(d) * (i % 2 === 0 ? 1 : 3), 0);
  return `${body}${(10 - (sum % 10)) % 10}`;
}

export interface FixtureProduct {
  id: string;
  sku: string;
  name: string;
  brandId: string;
  categoryId: string;
  attributes: Record<string, string | number | boolean>;
}
// El código INTERNAL no va aquí: lo crea la base al insertar el producto.
export interface FixtureCode {
  productId: string;
  type: 'OEM' | 'SUPPLIER' | 'EAN';
  code: string;
}
export interface FixtureVehicle {
  id: string;
  make: string;
  model: string;
  generation: string;
  yearFrom: number;
  yearTo: number;
  engine: string;
  fuel: string;
}
export interface CatalogFixture {
  brands: { id: string; name: string }[];
  categories: { id: string; name: string }[];
  products: FixtureProduct[];
  codes: FixtureCode[];
  vehicles: FixtureVehicle[];
  compatibility: { productId: string; vehicleId: string }[];
  equivalences: { a: string; b: string; type: 'IDENTICAL' | 'ALTERNATIVE' }[];
  // OEM asignados a más de un producto de marcas distintas (ADR-027 §2).
  sharedOemCount: number;
}

export function generateCatalog(productCount = DEFAULT_PRODUCT_COUNT): CatalogFixture {
  const r = createRng(FIXTURE_SEED);
  const brands = PART_BRANDS.map((name) => ({ id: uuidFrom(r), name }));
  const categories = [...new Set(FAMILIES.map((f) => f.category))].map((name) => ({
    id: uuidFrom(r),
    name,
  }));
  const categoryId = new Map(categories.map((c) => [c.name, c.id]));

  const vehicles: FixtureVehicle[] = VEHICLE_MODELS.flatMap((m) =>
    m.generations.flatMap(([generation, yearFrom, yearTo]) =>
      ENGINES.slice(0, int(r, 2, ENGINES.length)).map(([engine, fuel]) => ({
        id: uuidFrom(r),
        make: m.make,
        model: m.model,
        generation,
        yearFrom,
        yearTo,
        engine,
        fuel,
      })),
    ),
  );

  const products: FixtureProduct[] = [];
  const codes: FixtureCode[] = [];
  const compatibility: CatalogFixture['compatibility'] = [];
  const oemPool: { code: string; brandId: string }[] = [];
  let sharedOemCount = 0;

  for (let i = 1; i <= productCount; i++) {
    const family = pick(r, FAMILIES);
    const brand = pick(r, brands);
    const first = pick(r, vehicles);
    const product: FixtureProduct = {
      id: uuidFrom(r),
      sku: `REP-${String(i).padStart(7, '0')}`,
      name: `${family.name} ${pick(r, family.qualifiers)} ${brand.name} para ${first.model} ${first.generation}`,
      brandId: brand.id,
      categoryId: categoryId.get(family.category)!,
      attributes: family.attributes(r),
    };
    products.push(product);

    const reusable = oemPool.length > 0 && r() < 0.15 ? pick(r, oemPool) : undefined;
    if (reusable && reusable.brandId !== brand.id) {
      codes.push({ productId: product.id, type: 'OEM', code: reusable.code });
      sharedOemCount++;
    } else {
      const code = pick(r, OEM_SHAPES)(r);
      codes.push({ productId: product.id, type: 'OEM', code });
      oemPool.push({ code, brandId: brand.id });
    }
    codes.push({ productId: product.id, type: 'SUPPLIER', code: pick(r, SUPPLIER_SHAPES)(r) });
    if (r() < 0.4) codes.push({ productId: product.id, type: 'EAN', code: fictionalEan(i) });

    const compatible = new Set([first.id]);
    for (let n = int(r, 0, 3); n > 0; n--) compatible.add(pick(r, vehicles).id);
    for (const vehicleId of compatible) compatibility.push({ productId: product.id, vehicleId });
  }

  const pairs = new Map<string, CatalogFixture['equivalences'][number]>();
  while (pairs.size < Math.floor(productCount / 4)) {
    const [x, y] = [pick(r, products).id, pick(r, products).id];
    if (x === y) continue;
    const [a, b] = x < y ? [x, y] : [y, x];
    pairs.set(`${a}|${b}`, { a, b, type: r() < 0.4 ? 'IDENTICAL' : 'ALTERNATIVE' });
  }

  return {
    brands,
    categories,
    products,
    codes,
    vehicles,
    compatibility,
    equivalences: [...pairs.values()],
    sharedOemCount,
  };
}

async function insertRows(
  client: pg.Client,
  table: string,
  columns: Record<string, string>,
  rows: object[],
): Promise<void> {
  const names = Object.keys(columns);
  const definition = names.map((n) => `"${n}" ${columns[n]}`).join(', ');
  const list = names.map((n) => `"${n}"`).join(', ');
  for (let i = 0; i < rows.length; i += 2000) {
    await client.query(
      `insert into ${table} (${list}) select ${list} from jsonb_to_recordset($1::jsonb) as x(${definition})`,
      [JSON.stringify(rows.slice(i, i + 2000))],
    );
  }
}

// Carga por lotes y deja las estadísticas al día. Necesita un rol con INSERT y ser dueño para ANALYZE.
export async function loadCatalog(client: pg.Client, fixture: CatalogFixture): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    "insert into organization (name, slug) values ('Repuestos de prueba', 'fixture-catalogo') returning id",
  );
  const organization_id = rows[0]!.id;
  const org = { organization_id };
  const uuid = 'uuid';

  await client.query(
    `insert into branch (organization_id, code, name, is_central)
     values ($1, 'CEN', 'Central', true), ($1, 'NOR', 'Norte', false), ($1, 'SUR', 'Sur', false)`,
    [organization_id],
  );
  await insertRows(
    client,
    'brand',
    { id: uuid, organization_id: uuid, name: 'text' },
    fixture.brands.map((b) => ({ ...b, ...org })),
  );
  await insertRows(
    client,
    'category',
    { id: uuid, organization_id: uuid, name: 'text' },
    fixture.categories.map((c) => ({ ...c, ...org })),
  );
  await insertRows(
    client,
    'product',
    {
      id: uuid,
      organization_id: uuid,
      sku: 'text',
      name: 'text',
      brand_id: uuid,
      category_id: uuid,
      attributes: 'jsonb',
    },
    fixture.products.map((p) => ({
      id: p.id,
      ...org,
      sku: p.sku,
      name: p.name,
      brand_id: p.brandId,
      category_id: p.categoryId,
      attributes: p.attributes,
    })),
  );
  await insertRows(
    client,
    'product_code',
    { organization_id: uuid, product_id: uuid, type: 'product_code_type', code: 'text' },
    fixture.codes.map((c) => ({ ...org, product_id: c.productId, type: c.type, code: c.code })),
  );
  await insertRows(
    client,
    'vehicle',
    {
      id: uuid,
      organization_id: uuid,
      make: 'text',
      model: 'text',
      generation: 'text',
      year_from: 'smallint',
      year_to: 'smallint',
      engine: 'text',
      fuel: 'text',
    },
    fixture.vehicles.map((v) => ({
      id: v.id,
      ...org,
      make: v.make,
      model: v.model,
      generation: v.generation,
      year_from: v.yearFrom,
      year_to: v.yearTo,
      engine: v.engine,
      fuel: v.fuel,
    })),
  );
  await insertRows(
    client,
    'product_compatibility',
    { organization_id: uuid, product_id: uuid, vehicle_id: uuid },
    fixture.compatibility.map((c) => ({
      ...org,
      product_id: c.productId,
      vehicle_id: c.vehicleId,
    })),
  );
  await insertRows(
    client,
    'product_equivalence',
    {
      organization_id: uuid,
      product_a_id: uuid,
      product_b_id: uuid,
      type: 'equivalence_type',
    },
    fixture.equivalences.map((e) => ({
      ...org,
      product_a_id: e.a,
      product_b_id: e.b,
      type: e.type,
    })),
  );
  await client.query('analyze');
  return organization_id;
}
