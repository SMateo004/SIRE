// Catálogo INVENTADO para el prototipo. Los códigos tienen forma real pero no están verificados, y
// las compatibilidades no sirven para vender. Precios y costos en centavos de una unidad ficticia.

export type CodeType = 'INTERNO' | 'OEM' | 'PROVEEDOR' | 'EAN';
export type EquivalenceType = 'IDENTICO' | 'ALTERNATIVO';

export interface Vehicle {
  make: string;
  model: string;
  from: number;
  to: number;
  engine: string;
}

export interface Product {
  id: string;
  name: string;
  brand: string;
  category: string;
  codes: { type: CodeType; value: string }[];
  vehicle: Vehicle;
  priceCents: number;
  costCents: number;
  stock: number;
  location: string;
  equivalents: { id: string; type: EquivalenceType }[];
  minMarginBp?: number;
}

interface VehicleSeed extends Vehicle {
  key: string;
  diesel?: boolean;
}

const VEHICLES: VehicleSeed[] = [
  {
    key: 'hilux',
    make: 'Toyota',
    model: 'Hilux',
    from: 2005,
    to: 2015,
    engine: '2.5 D-4D',
    diesel: true,
  },
  {
    key: 'hilux2',
    make: 'Toyota',
    model: 'Hilux',
    from: 2016,
    to: 2024,
    engine: '2.8 GD',
    diesel: true,
  },
  { key: 'corolla', make: 'Toyota', model: 'Corolla', from: 2003, to: 2013, engine: '1.8' },
  { key: 'corolla2', make: 'Toyota', model: 'Corolla', from: 2014, to: 2022, engine: '1.6' },
  { key: 'rav4', make: 'Toyota', model: 'RAV4', from: 2006, to: 2018, engine: '2.4' },
  {
    key: 'prado',
    make: 'Toyota',
    model: 'Land Cruiser Prado',
    from: 2003,
    to: 2020,
    engine: '3.0 D-4D',
    diesel: true,
  },
  { key: 'noah', make: 'Toyota', model: 'Noah', from: 2001, to: 2013, engine: '2.0' },
  { key: 'vitz', make: 'Toyota', model: 'Vitz', from: 2005, to: 2016, engine: '1.3' },
  { key: 'vitara', make: 'Suzuki', model: 'Grand Vitara', from: 2006, to: 2015, engine: '2.0' },
  { key: 'swift', make: 'Suzuki', model: 'Swift', from: 2011, to: 2020, engine: '1.4' },
  {
    key: 'frontier',
    make: 'Nissan',
    model: 'Frontier',
    from: 2008,
    to: 2020,
    engine: '2.5 dCi',
    diesel: true,
  },
  { key: 'sentra', make: 'Nissan', model: 'Sentra', from: 2007, to: 2019, engine: '1.8' },
  {
    key: 'l200',
    make: 'Mitsubishi',
    model: 'L200',
    from: 2008,
    to: 2019,
    engine: '2.5 DI-D',
    diesel: true,
  },
  { key: 'tucson', make: 'Hyundai', model: 'Tucson', from: 2010, to: 2020, engine: '2.0' },
  { key: 'accent', make: 'Hyundai', model: 'Accent', from: 2012, to: 2020, engine: '1.4' },
  { key: 'sportage', make: 'Kia', model: 'Sportage', from: 2011, to: 2021, engine: '2.0' },
  { key: 'rio', make: 'Kia', model: 'Rio', from: 2012, to: 2021, engine: '1.4' },
];

interface PartSeed {
  key: string;
  name: string;
  dieselName?: string;
  category: string;
  brands: [string, string];
  costCents: number;
  aisle: string;
  equivalence: EquivalenceType;
}

const PARTS: PartSeed[] = [
  {
    key: 'aceite',
    name: 'Filtro de aceite',
    category: 'Filtros',
    brands: ['Bosch', 'Sakura'],
    costCents: 2800,
    aisle: 'A',
    equivalence: 'IDENTICO',
  },
  {
    key: 'aire',
    name: 'Filtro de aire',
    category: 'Filtros',
    brands: ['Mann-Filter', 'Sakura'],
    costCents: 4500,
    aisle: 'B',
    equivalence: 'IDENTICO',
  },
  {
    key: 'pastillas',
    name: 'Pastillas de freno delanteras',
    category: 'Frenos',
    brands: ['Akebono', 'TRW'],
    costCents: 14500,
    aisle: 'C',
    equivalence: 'ALTERNATIVO',
  },
  {
    key: 'bujia',
    name: 'Bujía de encendido',
    dieselName: 'Bujía de precalentamiento',
    category: 'Encendido',
    brands: ['NGK', 'Denso'],
    costCents: 2600,
    aisle: 'D',
    equivalence: 'IDENTICO',
  },
  {
    key: 'correa',
    name: 'Correa de accesorios',
    category: 'Correas',
    brands: ['Gates', 'Mitsuboshi'],
    costCents: 7200,
    aisle: 'E',
    equivalence: 'ALTERNATIVO',
  },
  {
    key: 'amortiguador',
    name: 'Amortiguador delantero',
    category: 'Suspensión',
    brands: ['KYB', 'Monroe'],
    costCents: 32000,
    aisle: 'F',
    equivalence: 'ALTERNATIVO',
  },
];

const OEM_PREFIX: Record<string, Record<string, string>> = {
  Toyota: {
    aceite: '90915-',
    aire: '17801-',
    pastillas: '04465-',
    bujia: '90919-',
    correa: '90916-',
    amortiguador: '48510-',
  },
  Nissan: {
    aceite: '15208-',
    aire: '16546-',
    pastillas: 'D1060-',
    bujia: '22401-',
    correa: '11720-',
    amortiguador: '56110-',
  },
  Suzuki: {
    aceite: '16510-',
    aire: '13780-',
    pastillas: '55810-',
    bujia: '09482-',
    correa: '17521-',
    amortiguador: '41601-',
  },
  Mitsubishi: {
    aceite: '1230A-',
    aire: '1500A-',
    pastillas: '4605A-',
    bujia: '1822A-',
    correa: '1340A-',
    amortiguador: '4060A-',
  },
  Hyundai: {
    aceite: '26300-',
    aire: '28113-',
    pastillas: '58101-',
    bujia: '18855-',
    correa: '25212-',
    amortiguador: '54650-',
  },
  Kia: {
    aceite: '26300-',
    aire: '28113-',
    pastillas: '58101-',
    bujia: '18855-',
    correa: '25212-',
    amortiguador: '54650-',
  },
};

// Los que usa el guion de la demostración.
const OEM_OVERRIDE: Record<string, string> = {
  'hilux/aceite': '90915-YZZD2',
  'corolla/aceite': '90915-YZZE1',
  'corolla/aire': '17801-22020',
  'hilux/pastillas': '04465-0K240',
};
const BRAND_CODE_OVERRIDE: Record<string, string> = {
  'corolla/aceite/Bosch': '0 986 AF0 143',
};

// Sin stock, para mostrar equivalentes. La clave termina en la marca.
const OUT_OF_STOCK = new Set([
  'hilux/pastillas/Akebono',
  'rio/correa/Gates',
  'rio/correa/Mitsuboshi',
]);

// Pseudoaleatorio fijo: el catálogo es siempre el mismo.
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

const ALPHANUM = '0123456789ABCDEFGHJKLMNPRSTUVWXYZ';
function chars(seed: number, length: number): string {
  let out = '';
  let n = seed;
  for (let i = 0; i < length; i++) {
    out += ALPHANUM.charAt(n % ALPHANUM.length);
    n = Math.floor(n / ALPHANUM.length) + 7919 * (i + 1);
  }
  return out;
}

function brandCode(brand: string, seed: number): string {
  const n = String(1000 + (seed % 9000));
  switch (brand) {
    case 'Bosch':
      return `0 986 AF${n.slice(0, 1)} ${n.slice(1)}`;
    case 'Sakura':
      return `C-${n}`;
    case 'Mann-Filter':
      return `C ${n.slice(0, 2)} ${n.slice(2)}/1`;
    case 'Akebono':
      return `AN-${n.slice(0, 3)}WK`;
    case 'TRW':
      return `GDB${n}`;
    case 'NGK':
      return `BKR${n.slice(0, 1)}E-${n.slice(1, 3)}`;
    case 'Denso':
      return `K${n.slice(0, 2)}PR-U${n.slice(2)}`;
    case 'Gates':
      return `${n.slice(0, 1)}PK${n.slice(1)}`;
    case 'Mitsuboshi':
      return `MB-${n}`;
    case 'KYB':
      return `33${n}`;
    default:
      return `G${n}`;
  }
}

function build(): Product[] {
  const products: Product[] = [];
  let sequence = 0;
  for (const vehicle of VEHICLES) {
    for (const part of PARTS) {
      const pairKey = `${vehicle.key}/${part.key}`;
      const prefix = OEM_PREFIX[vehicle.make]?.[part.key] ?? '00000-';
      const oem = OEM_OVERRIDE[pairKey] ?? `${prefix}${chars(hash(pairKey), 5)}`;
      const name = vehicle.diesel && part.dieselName ? part.dieselName : part.name;
      const ids: string[] = [];
      part.brands.forEach((brand, brandIndex) => {
        sequence += 1;
        const key = `${pairKey}/${brand}`;
        const seed = hash(key);
        const id = `SR-${String(sequence).padStart(5, '0')}`;
        ids.push(id);
        const costCents = Math.round((part.costCents * (85 + (seed % 40) + brandIndex * 8)) / 100);
        // Precio redondeado a la unidad, con un margen de lista holgado.
        const priceCents = Math.round(costCents / (0.5 + (seed % 7) / 100) / 100) * 100;
        const stock = OUT_OF_STOCK.has(key) ? 0 : seed % 11 === 0 ? 0 : 2 + (seed % 23);
        const codes: Product['codes'] = [
          { type: 'INTERNO', value: id },
          { type: 'OEM', value: oem },
          { type: 'PROVEEDOR', value: BRAND_CODE_OVERRIDE[key] ?? brandCode(brand, seed) },
        ];
        if (seed % 2 === 0) {
          codes.push({ type: 'EAN', value: `789${String(seed).padStart(10, '0').slice(0, 10)}` });
        }
        products.push({
          id,
          name,
          brand,
          category: part.category,
          codes,
          vehicle: {
            make: vehicle.make,
            model: vehicle.model,
            from: vehicle.from,
            to: vehicle.to,
            engine: vehicle.engine,
          },
          priceCents,
          costCents,
          stock,
          location: `${part.aisle}-${String(1 + (seed % 14)).padStart(2, '0')}-${1 + (seed % 5)}`,
          equivalents: [],
          ...(seed % 19 === 0 ? { minMarginBp: 2500 } : {}),
        });
      });
      // Equivalencia simétrica entre las dos marcas del mismo repuesto.
      const a = products.find((p) => p.id === ids[0]);
      const b = products.find((p) => p.id === ids[1]);
      if (a && b) {
        a.equivalents.push({ id: b.id, type: part.equivalence });
        b.equivalents.push({ id: a.id, type: part.equivalence });
      }
    }
  }
  return products;
}

export const PRODUCTS: Product[] = build();
export const PRODUCT_BY_ID = new Map(PRODUCTS.map((p) => [p.id, p]));

export const EXAMPLE_QUERIES = [
  '0 986-AF 0143',
  '90915 yzzd2',
  'corolla 2010 filtro aceite',
  'pastillas hilux 2012',
  'bujia sportage',
];
