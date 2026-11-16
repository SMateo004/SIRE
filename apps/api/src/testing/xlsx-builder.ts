import { Deflate, deflateSync } from 'fflate';

// Arma en el test los archivos que el importador tiene que leer o rechazar (IMP-04: los archivos de
// prueba se generan en el test). El zip se escribe a mano para poder fabricar casos que una librería
// no deja armar: entrada cifrada, tamaño declarado falso o una bomba de varios GiB.

export interface ZipEntry {
  readonly name: string;
  /** Contenido sin comprimir: se guarda con deflate. */
  readonly data?: Uint8Array;
  /** Contenido ya comprimido con deflate y el tamaño que se declara en el zip. */
  readonly deflated?: { readonly bytes: Uint8Array; readonly declaredSize: number };
  /** Marca la entrada como cifrada (bit 0 de los flags), sin cifrarla de verdad. */
  readonly encrypted?: boolean;
}

const encoder = new TextEncoder();

export const utf8 = (text: string): Uint8Array => encoder.encode(text);

/** Una línea de CSV como la escribe Excel: comillas solo donde hacen falta. */
export function csvLine(fields: readonly string[], separator: ',' | ';' = ','): string {
  return fields
    .map((field) => (/[",;\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field))
    .join(separator);
}

export function buildZip(entries: readonly ZipEntry[]): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = utf8(entry.name);
    const compressed = entry.deflated?.bytes ?? deflateSync(entry.data ?? new Uint8Array(0));
    const size = entry.deflated?.declaredSize ?? entry.data?.length ?? 0;
    const flags = 0x0800 | (entry.encrypted ? 1 : 0);

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, flags, true);
    local.setUint16(8, 8, true);
    local.setUint32(18, compressed.length, true);
    local.setUint32(22, size, true);
    local.setUint16(26, name.length, true);
    locals.push(new Uint8Array(local.buffer), name, compressed);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(8, flags, true);
    central.setUint16(10, 8, true);
    central.setUint32(20, compressed.length, true);
    central.setUint32(24, size, true);
    central.setUint16(28, name.length, true);
    central.setUint32(42, offset, true);
    centrals.push(new Uint8Array(central.buffer), name);

    offset += 30 + name.length + compressed.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return concat([...locals, ...centrals, new Uint8Array(end.buffer)]);
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/**
 * Comprime `prefix + repeat × filler + suffix` sin tener nunca el contenido entero en memoria.
 * Sirve para la bomba de zip: unos MiB comprimidos que se expanden a varios GiB.
 */
export function deflateRepeated(
  prefix: string,
  filler: Uint8Array,
  repeat: number,
  suffix: string,
): { bytes: Uint8Array; declaredSize: number } {
  const chunks: Uint8Array[] = [];
  const deflate = new Deflate({ level: 9 }, (chunk) => chunks.push(chunk));
  deflate.push(utf8(prefix));
  for (let i = 0; i < repeat; i++) deflate.push(filler);
  deflate.push(utf8(suffix), true);
  const declaredSize = utf8(prefix).length + filler.length * repeat + utf8(suffix).length;
  return { bytes: concat(chunks), declaredSize: Math.min(declaredSize, 0xffffffff) };
}

// ---------- SpreadsheetML mínimo, con la forma en que lo escribe Excel ----------

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const escapeXml = (text: string): string =>
  text.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);

/** Una celda: texto (va a sharedStrings), número, fórmula con o sin valor, o XML literal. */
export type CellSpec =
  | string
  | number
  | null
  | { readonly formula: string; readonly value?: string; readonly type?: 'str' | 'n' | 'e' }
  | { readonly inline: string }
  | { readonly raw: string };

export interface SheetSpec {
  readonly name: string;
  readonly rows: readonly (readonly CellSpec[])[];
  /** XML que reemplaza la hoja entera (para casos inválidos). */
  readonly rawXml?: string;
}

export interface WorkbookOptions {
  readonly macroEnabled?: boolean;
  readonly extraEntries?: readonly ZipEntry[];
  /** Entradas que reemplazan a las generadas con el mismo nombre (por ejemplo, una hoja bomba). */
  readonly replaceEntries?: readonly ZipEntry[];
  /** Reemplaza el XML de sharedStrings (para casos inválidos). */
  readonly sharedStringsXml?: string;
}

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

/** Arma un .xlsx con las hojas dadas, compartiendo los textos como hace Excel. */
export function buildXlsx(sheets: readonly SheetSpec[], options: WorkbookOptions = {}): Uint8Array {
  const strings: string[] = [];
  const stringIndex = new Map<string, number>();
  const share = (text: string): number => {
    let index = stringIndex.get(text);
    if (index === undefined) {
      index = strings.length;
      strings.push(text);
      stringIndex.set(text, index);
    }
    return index;
  };

  const sheetXml = sheets.map((sheet) => sheet.rawXml ?? renderSheet(sheet, share));
  const sst =
    options.sharedStringsXml ??
    `${XML_DECL}<sst xmlns="${NS}" count="${strings.length}" uniqueCount="${strings.length}">` +
      strings.map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`).join('') +
      '</sst>';

  const mainType = options.macroEnabled
    ? 'application/vnd.ms-excel.sheet.macroEnabled.main+xml'
    : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
  const contentTypes =
    `${XML_DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    `<Override PartName="/xl/workbook.xml" ContentType="${mainType}"/>` +
    sheets
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join('') +
    '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
    '</Types>';
  const workbook =
    `${XML_DECL}<workbook xmlns="${NS}" xmlns:r="${REL_NS}"><sheets>` +
    sheets
      .map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('') +
    '</sheets></workbook>';
  const workbookRels =
    `${XML_DECL}<Relationships xmlns="${PKG_REL}">` +
    sheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join('') +
    `<Relationship Id="rId${sheets.length + 1}" Type="${REL_NS}/sharedStrings" Target="sharedStrings.xml"/>` +
    '</Relationships>';
  const rootRels =
    `${XML_DECL}<Relationships xmlns="${PKG_REL}">` +
    `<Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/>` +
    '</Relationships>';

  const generated: ZipEntry[] = [
    { name: '[Content_Types].xml', data: utf8(contentTypes) },
    { name: '_rels/.rels', data: utf8(rootRels) },
    { name: 'xl/workbook.xml', data: utf8(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: utf8(workbookRels) },
    ...sheetXml.map((xml, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: utf8(xml) })),
    { name: 'xl/sharedStrings.xml', data: utf8(sst) },
  ];
  const replacements = new Map((options.replaceEntries ?? []).map((e) => [e.name, e]));
  return buildZip([
    ...generated.map((entry) => replacements.get(entry.name) ?? entry),
    ...(options.extraEntries ?? []),
  ]);
}

function renderSheet(sheet: SheetSpec, share: (text: string) => number): string {
  const rows = sheet.rows
    .map((cells, r) => {
      const rowNumber = r + 1;
      const rendered = cells
        .map((cell, c) => renderCell(`${columnLetter(c)}${rowNumber}`, cell, share))
        .join('');
      return `<row r="${rowNumber}">${rendered}</row>`;
    })
    .join('');
  return `${XML_DECL}<worksheet xmlns="${NS}" xmlns:r="${REL_NS}"><sheetData>${rows}</sheetData></worksheet>`;
}

function renderCell(ref: string, cell: CellSpec, share: (text: string) => number): string {
  if (cell === null) return '';
  if (typeof cell === 'string') return `<c r="${ref}" t="s"><v>${share(cell)}</v></c>`;
  if (typeof cell === 'number') return `<c r="${ref}"><v>${cell}</v></c>`;
  if ('raw' in cell) return cell.raw;
  if ('inline' in cell)
    return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(cell.inline)}</t></is></c>`;
  const type = cell.type && cell.type !== 'n' ? ` t="${cell.type}"` : '';
  const value = cell.value === undefined ? '' : `<v>${escapeXml(cell.value)}</v>`;
  return `<c r="${ref}"${type}><f>${escapeXml(cell.formula)}</f>${value}</c>`;
}
