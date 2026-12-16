// Cabeceras de seguridad (OLEADA 5): todas las respuestas, sin pisar las que una ruta ya fijó (la
// impresión de ventas y cotizaciones lleva su propia Content-Security-Policy).
//  - nosniff, sin marcos (X-Frame-Options y frame-ancestors), sin referrer, mismo origen para recursos.
//  - HSTS: la cookie de sesión ya es Secure, así que la web solo se usa por HTTPS (los navegadores
//    ignoran HSTS en http://localhost).
//  - CSP: la API devuelve JSON o HTML de impresión y no necesita cargar nada; la web propia carga solo
//    de su origen (estilos en línea de React y data: para íconos). Swagger (/api/docs) no lleva CSP.
const API_CSP = "default-src 'none'; frame-ancestors 'none'";
const WEB_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const FIXED: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'strict-transport-security': 'max-age=15552000',
};

export function securityHeadersFor(url: string): Record<string, string> {
  const path = url.split('?')[0] ?? '';
  const isDocs = /^\/api\/docs(\/|$)/.test(path);
  const isApi = /^\/(api|health)(\/|$)/.test(path);
  return { ...FIXED, ...(isDocs ? {} : { 'content-security-policy': isApi ? API_CSP : WEB_CSP }) };
}
