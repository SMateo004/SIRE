import { DEFAULT_TIME_ZONE, money } from '@sisrep/shared';
import type { QuoteLine } from './quote.js';

// Versión imprimible de una cotización (decisión 5). HTML autocontenido con CSS de impresión, en BOB.
// No es una factura (`CLAUDE.md` §3) y nunca lleva costos ni márgenes.

export interface PrintableQuote {
  organizationName: string;
  branchName: string;
  number: number;
  createdAt: Date;
  validUntil: Date;
  sellerName: string;
  lines: readonly QuoteLine[];
  totals: { gross: string; discount: string; total: string; iva: string; it: string };
  ivaRate: string;
  itRate: string;
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

// `Bs 1.234,50`: a 2 decimales, mitad hacia arriba, sin pasar por `number` (ADR-004).
export function formatBob(text: string): string {
  const fixed = money(text).toFixed(2);
  const [integer = '0', decimals = '00'] = fixed.split('.');
  return `Bs ${integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${decimals}`;
}

// '0.1300' → '13 %'
export function formatRate(text: string): string {
  const percent = money(text).mul(100).toDecimalPlaces(2).toString().replace('.', ',');
  return `${percent} %`;
}

const dateFormat = new Intl.DateTimeFormat('es-BO', {
  timeZone: DEFAULT_TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

const STYLES = `
  :root { color-scheme: light; }
  body { font-family: system-ui, sans-serif; color: #111; margin: 24px; font-size: 14px; }
  header { display: flex; justify-content: space-between; align-items: baseline; }
  h1 { font-size: 20px; margin: 0; }
  .meta { color: #333; margin: 4px 0 16px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 6px 8px; border-bottom: 1px solid #ccc; text-align: left; vertical-align: top; }
  th { border-bottom: 2px solid #111; }
  td.num, th.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .totals { margin-top: 16px; margin-left: auto; width: 320px; }
  .totals td { border: none; }
  .total td { font-weight: 700; border-top: 2px solid #111; }
  .note { margin-top: 24px; font-size: 12px; color: #333; }
  .print { margin: 16px 0; }
  @page { size: A4; margin: 15mm; }
  @media print {
    body { margin: 0; }
    .print { display: none; }
    tr { break-inside: avoid; }
  }
`;

export function renderQuoteHtml(quote: PrintableQuote): string {
  const rows = quote.lines
    .map(
      (line) => `
        <tr>
          <td>${escapeHtml(line.sku)}</td>
          <td>${escapeHtml(line.name)}</td>
          <td class="num">${line.quantity}</td>
          <td class="num">${formatBob(line.unitPrice)}</td>
          <td class="num">${formatBob(line.discount)}</td>
          <td class="num">${formatBob(line.net)}</td>
        </tr>`,
    )
    .join('');
  const title = `Cotización N.º ${quote.number}`;
  return `<!doctype html>
<html lang="es-BO">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLES}</style>
</head>
<body>
<header>
  <h1>${escapeHtml(quote.organizationName)}</h1>
  <strong>${escapeHtml(title)}</strong>
</header>
<p class="meta">Sucursal ${escapeHtml(quote.branchName)} · Fecha ${dateFormat.format(quote.createdAt)} · Válida hasta ${dateFormat.format(quote.validUntil)} · Atendió ${escapeHtml(quote.sellerName)}</p>
<p class="print">Para imprimir, use Ctrl+P. Esta línea no sale en el papel.</p>
<table>
  <thead>
    <tr>
      <th>Código</th><th>Producto</th><th class="num">Cant.</th>
      <th class="num">Precio unit.</th><th class="num">Descuento</th><th class="num">Importe</th>
    </tr>
  </thead>
  <tbody>${rows}
  </tbody>
</table>
<table class="totals">
  <tr><td>Subtotal</td><td class="num">${formatBob(quote.totals.gross)}</td></tr>
  <tr><td>Descuento</td><td class="num">${formatBob(quote.totals.discount)}</td></tr>
  <tr class="total"><td>Total</td><td class="num">${formatBob(quote.totals.total)}</td></tr>
  <tr><td>IVA incluido (${formatRate(quote.ivaRate)})</td><td class="num">${formatBob(quote.totals.iva)}</td></tr>
  <tr><td>IT (${formatRate(quote.itRate)})</td><td class="num">${formatBob(quote.totals.it)}</td></tr>
</table>
<p class="note">Precios en bolivianos (BOB). Cotización sin reserva de stock. Documento interno: no es una factura.</p>
</body>
</html>
`;
}
