import { createRequire } from 'node:module';
import type * as Sax from 'sax';
import { ImportFileError } from './import-file-error.js';
import { streamEntry, type DecompressionBudget, type ZipEntryInfo } from './zip.js';

// Lectura por eventos de una parte XML del .xlsx (ADR-037): sax en modo estricto, sin DOCTYPE y sin
// armar el árbol. Los nombres llegan sin prefijo de espacio de nombres.

export interface XmlHandlers {
  open?(name: string, attributes: Readonly<Record<string, string>>): void;
  close?(name: string): void;
  text?(text: string): void;
}

// sax es CommonJS y asigna sus exportaciones dentro de una función: Node no las ve como nombres
// importables desde ESM, así que se carga con require.
const sax = createRequire(import.meta.url)('sax') as typeof Sax;

const localName = (name: string): string => name.slice(name.indexOf(':') + 1);

export function parseXmlEntry(
  bytes: Uint8Array,
  entry: ZipEntryInfo,
  budget: DecompressionBudget,
  handlers: XmlHandlers,
): void {
  const parser = sax.parser(true, { trim: false, normalize: false, position: true });
  parser.onerror = (error) => {
    throw new ImportFileError(
      'INVALID_XML',
      `La parte ${entry.name} del archivo no es XML válido (${error.message.split('\n')[0]}).`,
    );
  };
  parser.ondoctype = () => {
    throw new ImportFileError(
      'DOCTYPE_NOT_ALLOWED',
      `La parte ${entry.name} del archivo declara un DOCTYPE, que Excel no escribe. Vuelva a ` +
        'guardar el archivo desde la plantilla.',
    );
  };
  parser.onopentag = (node) => {
    const attributes: Record<string, string> = {};
    // En modo sin espacios de nombres, sax entrega cada atributo como texto.
    const raw = node.attributes as Readonly<Record<string, string | { readonly value: string }>>;
    for (const [key, value] of Object.entries(raw)) {
      attributes[key] = typeof value === 'string' ? value : value.value;
    }
    handlers.open?.(localName(node.name), attributes);
  };
  parser.onclosetag = (name) => handlers.close?.(localName(name));
  parser.ontext = (text) => handlers.text?.(text);
  parser.oncdata = (text) => handlers.text?.(text);

  const decoder = new TextDecoder('utf-8', { fatal: true });
  const decode = (chunk?: Uint8Array): string => {
    try {
      return chunk ? decoder.decode(chunk, { stream: true }) : decoder.decode();
    } catch {
      throw new ImportFileError(
        'INVALID_XML',
        `La parte ${entry.name} del archivo no está en UTF-8.`,
      );
    }
  };
  streamEntry(bytes, entry, budget, (chunk) => {
    parser.write(decode(chunk));
  });
  parser.write(decode());
  parser.close();
}
