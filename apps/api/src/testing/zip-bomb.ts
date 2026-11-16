import { buildXlsx, deflateRepeated } from './xlsx-builder.js';

// Bomba de zip real para IMP-04: la hoja Productos declara 1 KiB y se expande a 1 GiB de espacios
// dentro de <sheetData>, que es XML válido. Solo la detiene un lector que cuente lo que descomprime.
//
// El pico de memoria se mide con maxRSS, que es del proceso y solo sube. Por eso cada tope se mide en
// su propio archivo de test, que Vitest corre en un proceso aparte, y `measureOnce` falla si el
// proceso ya hizo otra medición: así una medición nunca queda tapada por el pico de otra.

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
const SHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const MEASURED = Symbol.for('sisrep.zipBomb.measured');

export function buildZipBomb(headers: readonly string[]): Uint8Array {
  const bomb = deflateRepeated(
    `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${SHEET_NS}"><sheetData>`,
    new Uint8Array(MIB).fill(0x20),
    GIB / MIB,
    '</sheetData></worksheet>',
  );
  // La hoja generada se reemplaza por la bomba, que además miente sobre su tamaño.
  return buildXlsx([{ name: 'Productos', rows: [headers] }], {
    replaceEntries: [
      { name: 'xl/worksheets/sheet1.xml', deflated: { bytes: bomb.bytes, declaredSize: 1024 } },
    ],
  });
}

export interface BombMeasurement {
  readonly error: unknown;
  /** Lo que subió el pico de memoria del proceso (maxRSS) durante la lectura, en bytes. */
  readonly growth: number;
  readonly ms: number;
}

export function measureOnce(read: () => unknown): BombMeasurement {
  const scope = globalThis as Record<symbol, boolean>;
  if (scope[MEASURED]) {
    throw new Error('Este proceso ya midió una bomba: el pico de maxRSS taparía esta medición.');
  }
  scope[MEASURED] = true;
  const before = process.resourceUsage().maxRSS * 1024;
  const started = performance.now();
  let error: unknown;
  try {
    read();
  } catch (caught) {
    error = caught;
  }
  return {
    error,
    growth: process.resourceUsage().maxRSS * 1024 - before,
    ms: performance.now() - started,
  };
}
