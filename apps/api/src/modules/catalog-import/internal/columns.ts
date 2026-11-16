// Columnas de la plantilla docs/plantillas/plantilla-productos.xlsx, en orden (IMP-05). El test de la
// plantilla real comprueba que estos encabezados coinciden con los del archivo.

export const PRODUCT_COLUMNS = [
  { key: 'internalCode', header: 'Código interno' },
  { key: 'oem', header: 'OEM' },
  { key: 'supplierCode', header: 'Proveedor' },
  { key: 'name', header: 'Nombre' },
  { key: 'brand', header: 'Marca' },
  { key: 'category', header: 'Categoría' },
  { key: 'vehicles', header: 'Vehículos compatibles (Marca, Modelo, años; otro vehículo)' },
  { key: 'location', header: 'Ubicación' },
  { key: 'quantity', header: 'Cantidad' },
  { key: 'unitCost', header: 'Costo unitario de compra' },
  { key: 'currency', header: 'Moneda' },
  { key: 'notes', header: 'Notas' },
] as const;

export const COMPATIBILITY_COLUMNS = [
  { key: 'productCode', header: 'Código del producto' },
  { key: 'vehicleBrand', header: 'Marca del vehículo' },
  { key: 'model', header: 'Modelo' },
  { key: 'yearFrom', header: 'Año desde' },
  { key: 'yearTo', header: 'Año hasta' },
  { key: 'notes', header: 'Notas' },
  { key: 'status', header: 'Estado (no escribir)' },
  { key: 'problems', header: 'Qué falta o está mal (no escribir)' },
] as const;

export const PRODUCTS_SHEET = 'Productos';
export const COMPATIBILITY_SHEET = 'Compatibilidad';

export interface ImportLimits {
  /** Tamaño del archivo subido (IMP-04). */
  readonly maxFileBytes: number;
  /** Filas con datos por hoja, sin el encabezado (IMP-04). */
  readonly maxRows: number;
  /** Bytes descomprimidos de las partes que se leen (ADR-037, regla 2). */
  readonly maxDecompressedBytes: number;
  /** Largo máximo de una celda: el de Excel. */
  readonly maxCellChars: number;
}

export const IMPORT_LIMITS: ImportLimits = {
  maxFileBytes: 20 * 1024 * 1024,
  maxRows: 50_000,
  // [SUPUESTO] 128 MiB: el peor caso medido con 50.000 filas (textos largos y las fórmulas de la
  // plantilla copiadas en Compatibilidad) descomprime 101,4 MiB (ADR-037, "Medición del tope").
  maxDecompressedBytes: 128 * 1024 * 1024,
  maxCellChars: 32_767,
};

/** Letra de columna de Excel (0 → A, 25 → Z, 26 → AA). */
export function columnLetter(index: number): string {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

/** Texto sin espacios sobrantes, incluidos los no separables, en forma NFC. */
export function cleanText(text: string): string {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim();
}
