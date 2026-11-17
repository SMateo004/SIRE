import { beforeAll, describe, expect, it } from 'vitest';
import { buildZipBomb, measureOnce } from '../../testing/zip-bomb.js';
import { IMPORT_LIMITS, ImportFileError, PRODUCT_COLUMNS, readImportFile } from './index.js';

// IMP-04: bomba de zip real (1 GiB) leída con el tope de 128 MiB. Cada tope va en su propio archivo, y por lo
// tanto en su propio proceso, porque el pico de memoria (maxRSS) solo sube: ver testing/zip-bomb.ts.

const MIB = 1024 * 1024;
const LIMIT = IMPORT_LIMITS.maxDecompressedBytes;
/** Lo que el proceso puede crecer además del tope: buffers de 4 MiB, cadenas de sax y basura sin recolectar. */
const OVERHEAD = 48 * MIB;

let bombFile: Uint8Array;

beforeAll(() => {
  bombFile = buildZipBomb(PRODUCT_COLUMNS.map((c) => c.header));
}, 120_000);

describe('IMP-04: bomba de zip', () => {
  it(`con tope de ${LIMIT / MIB} MiB corta la lectura y el pico de memoria sigue al tope, no al GiB de la bomba`, () => {
    expect(bombFile.length).toBeLessThan(2 * MIB);
    const { error, growth, ms } = measureOnce(() =>
      readImportFile(bombFile, { ...IMPORT_LIMITS, maxDecompressedBytes: LIMIT }),
    );

    expect(error).toBeInstanceOf(ImportFileError);
    expect((error as ImportFileError).code).toBe('DECOMPRESSED_TOO_LARGE');
    expect(growth).toBeLessThan(LIMIT + OVERHEAD);
    console.info(
      `bomba de ${bombFile.length} bytes que se expande a 1 GiB: corte a ${LIMIT / MIB} MiB en ` +
        `${Math.round(ms)} ms; pico de memoria del proceso +${(growth / MIB).toFixed(1)} MiB`,
    );
  }, 120_000);
});
