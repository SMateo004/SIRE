import { beforeAll, describe, expect, it } from 'vitest';
import { buildXlsx, deflateRepeated } from '../../testing/xlsx-builder.js';
import {
  IMPORT_LIMITS,
  ImportFileError,
  PRODUCT_COLUMNS,
  readImportFile,
  type ImportLimits,
} from './index.js';

// IMP-04: bomba de zip real. La hoja Productos declara 1 KiB y se expande a 1 GiB de espacios
// dentro de <sheetData>, que es XML válido: el lector solo la detiene si cuenta lo que descomprime.
//
// La memoria se mide con el pico del proceso (maxRSS), que solo sube. Por eso los dos casos van en
// orden: primero con un tope de 8 MiB y después con el de 100 MiB. Lo que se comprueba es que el pico
// sigue al tope y no al tamaño de la bomba (1 GiB).

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
const SHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
/** Lo que el proceso puede crecer además del tope: buffers de 4 MiB, cadenas de sax y basura sin recolectar. */
const OVERHEAD = 48 * MIB;

let bombFile: Uint8Array;

beforeAll(() => {
  const bomb = deflateRepeated(
    `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${SHEET_NS}"><sheetData>`,
    new Uint8Array(MIB).fill(0x20),
    GIB / MIB,
    '</sheetData></worksheet>',
  );
  // La hoja generada se reemplaza por la bomba, que además miente sobre su tamaño.
  bombFile = buildXlsx([{ name: 'Productos', rows: [PRODUCT_COLUMNS.map((c) => c.header)] }], {
    replaceEntries: [
      { name: 'xl/worksheets/sheet1.xml', deflated: { bytes: bomb.bytes, declaredSize: 1024 } },
    ],
  });
}, 120_000);

function readBomb(limits: ImportLimits): { error: unknown; growth: number; ms: number } {
  const before = process.resourceUsage().maxRSS * 1024;
  const started = performance.now();
  let error: unknown;
  try {
    readImportFile(bombFile, limits);
  } catch (caught) {
    error = caught;
  }
  return {
    error,
    growth: process.resourceUsage().maxRSS * 1024 - before,
    ms: performance.now() - started,
  };
}

describe('IMP-04: bomba de zip', () => {
  it.each([8 * MIB, IMPORT_LIMITS.maxDecompressedBytes])(
    'con tope de %d bytes corta la lectura y el pico de memoria sigue al tope, no al GiB de la bomba',
    (limit) => {
      expect(bombFile.length).toBeLessThan(2 * MIB);
      const { error, growth, ms } = readBomb({ ...IMPORT_LIMITS, maxDecompressedBytes: limit });

      expect(error).toBeInstanceOf(ImportFileError);
      expect((error as ImportFileError).code).toBe('DECOMPRESSED_TOO_LARGE');
      expect(growth).toBeLessThan(limit + OVERHEAD);
      console.info(
        `bomba de ${bombFile.length} bytes que se expande a 1 GiB: corte a ${limit / MIB} MiB en ` +
          `${Math.round(ms)} ms; pico de memoria del proceso +${(growth / MIB).toFixed(1)} MiB`,
      );
    },
    120_000,
  );
});
