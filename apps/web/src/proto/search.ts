import type { CodeType, Product } from './data';

const stripAccents = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '');

// Quita espacios, guiones y todo lo que no sea letra o número: "0 986-AF 0143" = "0986AF0143".
export const normalizeCode = (text: string) =>
  stripAccents(text)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

const normalizeText = (text: string) =>
  stripAccents(text)
    .toLowerCase()
    .replace(/[-_./]/g, ' ');

export interface SearchHit {
  product: Product;
  matched?: { type: CodeType; value: string };
}

interface IndexEntry {
  product: Product;
  codes: { type: CodeType; value: string; normalized: string }[];
  text: string;
}

export function buildIndex(products: Product[]): IndexEntry[] {
  return products.map((product) => ({
    product,
    codes: product.codes.map((c) => ({ ...c, normalized: normalizeCode(c.value) })),
    text: normalizeText(
      `${product.name} ${product.brand} ${product.category} ${product.vehicle.make} ${product.vehicle.model} ${product.vehicle.engine}`,
    ),
  }));
}

const isYear = (token: string) => /^(19|20)\d{2}$/.test(token);

function tokenMatches(entry: IndexEntry, token: string): boolean {
  if (isYear(token)) {
    const year = Number(token);
    return entry.product.vehicle.from <= year && year <= entry.product.vehicle.to;
  }
  if (entry.text.includes(token)) return true;
  const code = normalizeCode(token);
  return code.length >= 3 && entry.codes.some((c) => c.normalized.includes(code));
}

// Un solo cuadro: primero los códigos (exacto, luego inicio, luego parte) y después texto y vehículo,
// donde cada palabra debe coincidir.
export function search(index: IndexEntry[], query: string): SearchHit[] {
  const full = normalizeCode(query);
  const tokens = normalizeText(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const ranked: { hit: SearchHit; rank: number }[] = [];
  for (const entry of index) {
    let rank = Number.POSITIVE_INFINITY;
    let matched: SearchHit['matched'];
    for (const code of entry.codes) {
      const codeRank =
        code.normalized === full
          ? 0
          : full.length >= 3 && code.normalized.startsWith(full)
            ? 1
            : full.length >= 4 && code.normalized.includes(full)
              ? 2
              : Number.POSITIVE_INFINITY;
      if (codeRank < rank) {
        rank = codeRank;
        matched = { type: code.type, value: code.value };
      }
    }
    if (rank === Number.POSITIVE_INFINITY && tokens.every((t) => tokenMatches(entry, t))) rank = 3;
    if (rank !== Number.POSITIVE_INFINITY) {
      ranked.push({
        hit: matched ? { product: entry.product, matched } : { product: entry.product },
        rank,
      });
    }
  }
  return ranked.sort((a, b) => a.rank - b.rank).map((r) => r.hit);
}
