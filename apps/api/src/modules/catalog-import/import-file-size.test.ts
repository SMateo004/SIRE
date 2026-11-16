import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildXlsx, type CellSpec } from '../../testing/xlsx-builder.js';
import {
  COMPATIBILITY_COLUMNS,
  IMPORT_LIMITS,
  normalizeProductRow,
  PRODUCT_COLUMNS,
  readImportFile,
} from './index.js';

// Medición que justifica el tope de 128 MiB descomprimidos (ADR-037, regla 2): libros de 50.000
// filas en Productos y 50.000 en Compatibilidad, con datos ficticios de largo realista o largos, con
// y sin las fórmulas de la plantilla en Compatibilidad. Los textos se comparten como hace Excel.

const MIB = 1024 * 1024;
const ROWS = IMPORT_LIMITS.maxRows;

const pad = (text: string, length: number) => text.padEnd(length, ' x').slice(0, length);

const VARIANTS = [
  'realista',
  'largo',
  'con las fórmulas de la plantilla en Compatibilidad',
  'largo y con las fórmulas de la plantilla en Compatibilidad',
] as const;
type Variant = (typeof VARIANTS)[number];

/** Las celdas G y H de la fila 5 de Compatibilidad en la plantilla real, con fórmula y valor vacío. */
function templateFormulaCells(): (row: number) => CellSpec[] {
  const template = readFileSync(
    new URL('../../../../../docs/plantillas/plantilla-productos.xlsx', import.meta.url),
  );
  const sheet = new TextDecoder().decode(
    unzipSync(new Uint8Array(template), {
      filter: (f) => f.name === 'xl/worksheets/sheet3.xml',
    })['xl/worksheets/sheet3.xml'],
  );
  const cell = (ref: string) => new RegExp(`<c r="${ref}"[^>]*>.*?</c>`).exec(sheet)![0];
  // La fórmula de G es compartida en la plantilla; al copiarla hasta 50.000 filas Excel la mantiene
  // compartida, pero H no lo es: cada fila lleva la fórmula completa.
  const g = cell('G5');
  const h = cell('H5');
  const atRow = (xml: string, row: number) => xml.replace(/(?<=[A-H])5(?![0-9])/g, String(row));
  return (row) => [{ raw: atRow(g, row) }, { raw: atRow(h, row) }];
}

function workbook(variant: Variant): Uint8Array {
  const long = variant.startsWith('largo');
  const formulas = variant.includes('fórmulas') ? templateFormulaCells() : null;
  const products: CellSpec[][] = [PRODUCT_COLUMNS.map((c) => c.header)];
  const compat: CellSpec[][] = [COMPATIBILITY_COLUMNS.map((c) => c.header)];
  for (let i = 0; i < ROWS; i++) {
    const n = String(i).padStart(6, '0');
    products.push([
      `FICT-${n}`,
      `OEM-FALSO-${n}`,
      `PROV-FALSO-${n}`,
      pad(`Repuesto de prueba ${n} para motor ficticio`, long ? 200 : 60),
      `Marca Ficticia ${i % 40}`,
      `Categoría Falsa ${i % 120}`,
      pad(
        `Marca Inventada, Modelo ${i % 300}, 2008-2013; Marca Ficticia, Modelo Dos, 2010`,
        long ? 250 : 80,
      ),
      `Z-${String(i % 50).padStart(2, '0')}-${i % 9}`,
      i % 25,
      Number(`${(i % 900) + 1}.${String(i % 97).padStart(2, '0')}99999999999`),
      'BOB',
      pad(`Nota de prueba ${n}`, long ? 250 : 30),
    ]);
    compat.push([
      `FICT-${n}`,
      `Marca Inventada`,
      `Modelo ${i % 300}`,
      2008,
      2013,
      null,
      ...(formulas?.(i + 2) ?? []),
    ]);
  }
  return buildXlsx([
    { name: 'Productos', rows: products },
    { name: 'Compatibilidad', rows: compat },
  ]);
}

describe('ADR-037: tamaño de un libro de 50.000 filas', () => {
  it.each(VARIANTS)(
    'textos %s: entra bajo 20 MB comprimido y bajo el tope descomprimido',
    (variant) => {
      const bytes = workbook(variant);
      const started = performance.now();
      const file = readImportFile(bytes);
      const readMs = performance.now() - started;
      const normalized = file.products.map(normalizeProductRow);
      const totalMs = performance.now() - started;

      expect(normalized).toHaveLength(ROWS);
      expect(file.compatibility).toHaveLength(ROWS);
      expect(bytes.length).toBeLessThan(IMPORT_LIMITS.maxFileBytes);
      expect(file.decompressedBytes).toBeLessThan(IMPORT_LIMITS.maxDecompressedBytes);
      console.info(
        `50.000 filas, ${variant}: ${(bytes.length / MIB).toFixed(2)} MiB ` +
          `comprimido, ${(file.decompressedBytes / MIB).toFixed(2)} MiB descomprimido ` +
          `(${((100 * file.decompressedBytes) / IMPORT_LIMITS.maxDecompressedBytes).toFixed(0)} % del tope); ` +
          `lectura ${Math.round(readMs)} ms, con normalización ${Math.round(totalMs)} ms`,
      );
    },
    120_000,
  );
});
