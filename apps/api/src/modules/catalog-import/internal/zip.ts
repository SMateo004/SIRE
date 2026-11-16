import { Inflate } from 'fflate';
import { ImportFileError } from './import-file-error.js';

// Lectura del zip de un .xlsx (ADR-037). El directorio central se lee a mano, así que solo se
// descomprimen las partes que se piden. Lo que sale de cada parte se cuenta: el tamaño que declara
// el zip no se usa como límite, porque puede ser falso.

export interface ZipEntryInfo {
  readonly name: string;
  readonly method: number;
  readonly compressedSize: number;
  readonly dataStart: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_MIN = 22;
const MAX_COMMENT = 0xffff;
/** Entrada comprimida que se entrega a la vez a `Inflate`: con deflate, sale a lo sumo ~4 MiB. */
const INFLATE_INPUT_CHUNK = 4 * 1024;
const STORED_OUTPUT_CHUNK = 64 * 1024;

const invalid = (detail: string) =>
  new ImportFileError('INVALID_XLSX', `El archivo .xlsx está dañado o no es válido: ${detail}.`);

/** Cuenta los bytes descomprimidos de todo el archivo y corta al pasar el tope. */
export class DecompressionBudget {
  private used = 0;

  constructor(private readonly limit: number) {}

  get bytes(): number {
    return this.used;
  }

  add(bytes: number): void {
    this.used += bytes;
    if (this.used > this.limit) {
      throw new ImportFileError(
        'DECOMPRESSED_TOO_LARGE',
        `El archivo se expande a más de ${Math.round(this.limit / (1024 * 1024))} MB al ` +
          'descomprimirlo. Use la plantilla sin agregar hojas, imágenes ni datos fuera de las columnas.',
      );
    }
  }
}

export function readCentralDirectory(bytes: Uint8Array): Map<string, ZipEntryInfo> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEndOfCentralDirectory(view);
  const totalEntries = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (totalEntries === 0xffff || centralOffset === 0xffffffff) throw invalid('usa ZIP64');
  if (centralOffset + centralSize > eocd) throw invalid('directorio central fuera de lugar');

  const names = new TextDecoder('utf-8');
  const entries = new Map<string, ZipEntryInfo>();
  let at = centralOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (at + 46 > eocd || view.getUint32(at, true) !== CENTRAL_SIGNATURE) {
      throw invalid('directorio central incompleto');
    }
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const compressedSize = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const localOffset = view.getUint32(at + 42, true);
    const name = names.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extraLength + commentLength;

    if (flags & 1) {
      throw new ImportFileError(
        'PROTECTED_FILE',
        'El archivo está protegido con contraseña. Guárdelo como .xlsx sin contraseña.',
      );
    }
    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== LOCAL_SIGNATURE) {
      throw invalid(`la parte ${name} no se encuentra`);
    }
    const dataStart =
      localOffset +
      30 +
      view.getUint16(localOffset + 26, true) +
      view.getUint16(localOffset + 28, true);
    if (dataStart + compressedSize > bytes.length) throw invalid(`la parte ${name} está cortada`);
    if (entries.has(name)) throw invalid(`la parte ${name} está repetida`);
    entries.set(name, { name, method, compressedSize, dataStart });
  }
  return entries;
}

/** Entrega el contenido descomprimido de una parte por pedazos, contando cada pedazo. */
export function streamEntry(
  bytes: Uint8Array,
  entry: ZipEntryInfo,
  budget: DecompressionBudget,
  onChunk: (chunk: Uint8Array) => void,
): void {
  const end = entry.dataStart + entry.compressedSize;
  if (entry.method === 0) {
    for (let at = entry.dataStart; at < end; at += STORED_OUTPUT_CHUNK) {
      const chunk = bytes.subarray(at, Math.min(at + STORED_OUTPUT_CHUNK, end));
      budget.add(chunk.length);
      onChunk(chunk);
    }
    return;
  }
  if (entry.method !== 8) throw invalid(`la parte ${entry.name} usa una compresión desconocida`);

  const inflate = new Inflate((chunk) => {
    budget.add(chunk.length);
    onChunk(chunk);
  });
  try {
    if (entry.compressedSize === 0) inflate.push(new Uint8Array(0), true);
    for (let at = entry.dataStart; at < end; at += INFLATE_INPUT_CHUNK) {
      const next = Math.min(at + INFLATE_INPUT_CHUNK, end);
      inflate.push(bytes.subarray(at, next), next === end);
    }
  } catch (error) {
    if (error instanceof ImportFileError) throw error;
    throw invalid(`la parte ${entry.name} no se puede descomprimir`);
  }
}

function findEndOfCentralDirectory(view: DataView): number {
  const lowest = Math.max(0, view.byteLength - EOCD_MIN - MAX_COMMENT);
  for (let at = view.byteLength - EOCD_MIN; at >= lowest; at--) {
    if (view.getUint32(at, true) === EOCD_SIGNATURE) return at;
  }
  throw invalid('no tiene directorio central');
}
