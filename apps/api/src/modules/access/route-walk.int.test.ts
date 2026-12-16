// Recorrido de TODAS las rutas (OLEADA 5): la lista sale de la tabla real de rutas, así que una ruta nueva
// entra sola. Cada ruta con permiso se llama como (a) un Vendedor y (b) un usuario con un rol sin permisos:
//  - si no tiene el permiso que la ruta exige, responde 403 con la forma única de error;
//  - ninguna respuesta (bien o mal) contiene campos de costo ni de margen, y nunca es un 500;
//  - sin sesión, toda ruta no pública responde 401.
// El Vendedor no tiene producto.ver_costo ni margen.ver: ninguna ruta le muestra costos.
import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { readRouteAccess } from '../../infra/http/index.js';
import { appRoutes } from '../../testing/app-routes.js';
import { SC1, useIdorFixture } from '../../testing/idor-fixture.js';
import { sensitiveKeysIn } from '../../testing/sensitive-audit.js';

const SKIP_SELF = /auth\/(logout|logout-all|password|reauth|mfa)/; // cambian la sesión del que prueba
const ANY_ID = '00000000-0000-4000-8000-000000000001';

describe('recorrido de todas las rutas como Vendedor y como usuario sin permisos', () => {
  const f = useIdorFixture();
  let seller = '';
  let nobody = '';
  let sellerKeys = new Set<string>();
  const routes: { label: string; method: string; url: string; kind: string; key: string }[] = [];

  const call = (method: string, url: string, token: string | null) =>
    f.app.inject({
      method: method as 'GET',
      url,
      remoteAddress: f.nextIp(),
      headers: {
        ...(token && { authorization: `Bearer ${token}` }),
        ...(method !== 'GET' && { 'content-type': 'application/json' }),
      },
      ...(method !== 'GET' && { payload: '{}' }),
    });

  it('prepara las rutas reales, un Vendedor y un usuario con un rol vacío', async () => {
    for (const route of await appRoutes()) {
      const access = readRouteAccess(route.handler, route.controller);
      routes.push({
        label: route.label,
        method: route.method.toUpperCase(),
        url: `/api/v1/${route.path.replace(/:[A-Za-z]+/g, ANY_ID)}`,
        kind: access?.kind ?? 'none',
        key: access?.kind === 'permission' ? access.key : '',
      });
    }
    expect(routes.length).toBeGreaterThan(80);
    expect(routes.filter((r) => r.kind === 'none')).toEqual([]);

    const sellerUser = await f.createSeller();
    seller = (await f.login(sellerUser.username)).token;
    sellerKeys = new Set(
      (
        await f.q<{ permission_key: string }>(
          `select distinct rp.permission_key from user_role_assignment a
           join role_permission rp on rp.role_id = a.role_id where a.user_id = $1`,
          [sellerUser.id],
        )
      ).map((row) => row.permission_key),
    );
    expect(sellerKeys.size).toBeGreaterThan(0);

    const [empty] = await f.q<{ id: string }>(
      `insert into role (organization_id, name, scope) select organization_id, 'Sin permisos', 'BRANCH'
       from branch where id = $1 returning id`,
      [SC1.id],
    );
    const noPermission = await f.createUser(empty!.id, SC1.id);
    nobody = (await f.login(noPermission.username)).token;
  });

  it('sin sesión, toda ruta no pública responde 401', async () => {
    const bad: string[] = [];
    for (const r of routes.filter((x) => x.kind !== 'public')) {
      const res = await call(r.method, r.url, null);
      if (res.statusCode !== 401) bad.push(`${r.label}: ${res.statusCode}`);
    }
    expect(bad).toEqual([]);
  });

  it('el usuario sin permisos recibe 403 en cada ruta con permiso, sin costos ni 500', async () => {
    const bad: string[] = [];
    for (const r of routes.filter((x) => x.kind === 'permission')) {
      const res = await call(r.method, r.url, nobody);
      if (res.statusCode !== 403) bad.push(`${r.label}: ${res.statusCode}`);
      if (sensitiveKeysIn(res.json()).length > 0) bad.push(`${r.label}: costos en el error`);
    }
    expect(bad).toEqual([]);
  });

  it('el Vendedor recibe 403 donde no tiene el permiso y nunca ve costos ni margen', async () => {
    const bad: string[] = [];
    let denied = 0;
    let allowed = 0;
    for (const r of routes.filter((x) => x.kind !== 'public')) {
      if (r.kind === 'self' && SKIP_SELF.test(r.url)) continue;
      const res = await call(r.method, r.url, seller);
      const mustDeny = r.kind === 'permission' && !sellerKeys.has(r.key);
      if (mustDeny) {
        denied += 1;
        if (res.statusCode !== 403) bad.push(`${r.label}: esperaba 403 y fue ${res.statusCode}`);
      } else {
        allowed += 1;
        if (res.statusCode >= 500)
          bad.push(`${r.label}: ${res.statusCode} ${res.body.slice(0, 200)}`);
      }
      let body: unknown = null;
      try {
        body = res.json();
      } catch {
        /* respuestas sin JSON (impresión, descargas) */
      }
      const leaks = sensitiveKeysIn(body);
      if (leaks.length > 0) bad.push(`${r.label}: ${leaks.slice(0, 3).join(', ')}`);
    }
    expect(bad).toEqual([]);
    // El recorrido tiene que cubrir ambos lados: no es válido si todo cae en uno.
    expect(denied).toBeGreaterThan(30);
    expect(allowed).toBeGreaterThan(10);
  }, 120_000);

  it('un error de una ruta que devuelve HTML sigue siendo JSON con la forma única (fue un 500)', async () => {
    const res = await call('GET', `/api/v1/cotizaciones/${ANY_ID}/imprimir`, seller);
    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(f.errorShape(res).code).toBe('QUOTE_NOT_FOUND');
  });
});
