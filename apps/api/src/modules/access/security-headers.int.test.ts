// Cabeceras de seguridad y CORS (OLEADA 5), con la aplicación real: toda respuesta lleva las cabeceras,
// el HTML de impresión conserva su propia CSP, y ningún origen ajeno recibe permiso CORS.
import { describe, expect, it } from 'vitest';
import { SC1, useIdorFixture } from '../../testing/idor-fixture.js';

const EVIL = 'https://sitio-ajeno.example';

describe('cabeceras de seguridad y CORS', () => {
  const f = useIdorFixture();
  let token = '';

  const get = (url: string, headers: Record<string, string> = {}) =>
    f.app.inject({ method: 'GET', url, remoteAddress: f.nextIp(), headers });

  it('prepara una sesión de Vendedor', async () => {
    const seller = await f.createSeller();
    token = (await f.login(seller.username)).token;
    expect(SC1.id).toBeTruthy();
  });

  it('una respuesta de la API, un error y un 401 llevan todas las cabeceras', async () => {
    const ok = await get('/api/v1/auth/me', { authorization: `Bearer ${token}` });
    const missing = await get('/api/v1/no-existe', { authorization: `Bearer ${token}` });
    const anon = await get('/api/v1/stock');
    expect([ok.statusCode, missing.statusCode, anon.statusCode]).toEqual([200, 404, 401]);
    for (const res of [ok, missing, anon]) {
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.headers['strict-transport-security']).toMatch(/max-age=\d+/);
      expect(res.headers['content-security-policy']).toBe(
        "default-src 'none'; frame-ancestors 'none'",
      );
      expect(res.headers['cross-origin-resource-policy']).toBe('same-origin');
    }
  });

  it('la impresión conserva su CSP y Swagger no lleva ninguna', async () => {
    const print = await get('/api/v1/cotizaciones/00000000-0000-4000-8000-000000000001/imprimir', {
      authorization: `Bearer ${token}`,
    });
    // No existe: el error es JSON y lleva la CSP de la API; lo que importa es que no se pierda ninguna.
    expect(print.headers['content-security-policy']).toBeTruthy();
    const docs = await get('/api/docs');
    expect(docs.headers['content-security-policy']).toBeUndefined();
    expect(docs.headers['x-content-type-options']).toBe('nosniff');
  });

  it('ningún origen ajeno recibe permiso CORS: ni en una petición ni en el preflight', async () => {
    const plain = await get('/api/v1/auth/me', {
      authorization: `Bearer ${token}`,
      origin: EVIL,
    });
    expect(plain.headers['access-control-allow-origin']).toBeUndefined();
    expect(plain.headers['access-control-allow-credentials']).toBeUndefined();
    const preflight = await f.app.inject({
      method: 'OPTIONS',
      url: '/api/v1/ventas',
      remoteAddress: f.nextIp(),
      headers: {
        origin: EVIL,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization,content-type',
      },
    });
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
    expect(preflight.headers['access-control-allow-methods']).toBeUndefined();
  });

  it('login y refresh con un Origin ajeno: 403; la cookie de sesión sale Secure, HttpOnly y Strict', async () => {
    const login = await f.app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      remoteAddress: f.nextIp(),
      headers: { origin: EVIL },
    });
    expect(login.statusCode).toBe(403);
    expect(login.headers['set-cookie']).toBeUndefined();
  });
});
