import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { readRouteAccess } from '../../infra/http/index.js';
import { appRoutes } from '../../testing/app-routes.js';

// B6-05: qué declara cada ruta. Una ruta nueva hace fallar este test hasta que alguien decida su
// declaración y la anote aquí: la tabla se revisa en el diff.
const EXPECTED = {
  'POST auth/login': 'public',
  'POST auth/refresh': 'public',
  'GET health/live': 'public',
  'GET health/ready': 'public',
  'GET api/docs': 'public',
  'POST auth/password': 'self',
  'POST auth/reauth': 'self',
  'POST auth/logout': 'self',
  'POST auth/logout-all': 'self',
  'GET auth/sessions': 'self',
  'GET auth/me': 'self',
  'POST auth/active-branch': 'self',
  'POST auth/mfa/enroll': 'self',
  'POST auth/mfa/enroll/confirm': 'self',
  'POST auth/mfa/verify': 'self',
  'POST auth/mfa/step-up': 'self',
  'POST auth/mfa/recovery-codes': 'self',
  'POST users/:id/password-reset': 'permission:usuario.gestionar',
  'POST users/:id/mfa-reset': 'permission:usuario.gestionar',
  // Inventario y compras: la sucursal llega en el cuerpo o en la consulta, y el handler la comprueba
  // con requireInBranch.
  'GET stock': 'permission:stock.ver',
  'POST stock/ajustes': 'permission:stock.ajustar',
  'GET productos/:id/kardex': 'permission:stock.ver',
  'POST compras': 'permission:compra.crear',
  'GET compras/:id': 'permission:compra.crear',
  // Ventas (HITO 6). Ver una venta y todo lo de cotizaciones usa venta.crear [SUPUESTO].
  'POST ventas': 'permission:venta.crear',
  'GET ventas': 'permission:venta.crear',
  'GET ventas/:id': 'permission:venta.crear',
  'POST ventas/:id/anular': 'permission:venta.anular',
  'POST ventas/:id/devolver': 'permission:venta.devolver',
  'POST cotizaciones': 'permission:venta.crear',
  'GET cotizaciones': 'permission:venta.crear',
  'GET cotizaciones/:id': 'permission:venta.crear',
  'POST cotizaciones/:id/convertir': 'permission:venta.crear',
  'GET cotizaciones/:id/imprimir': 'permission:venta.crear',
  // Precio aprobado (F13).
  'POST productos/:id/precio': 'permission:precio.editar',
  'GET productos/:id/precios': 'permission:producto.ver',
  // Catálogo: alta y edición de productos (ADR-027 §7).
  'POST productos': 'permission:producto.crear',
  'PATCH productos/:id': 'permission:producto.editar',
  'GET productos/:id': 'permission:producto.ver',
  'GET catalog/search': 'permission:producto.ver',
  'GET catalog/products/:id/equivalents': 'permission:producto.ver',
  'GET configuracion/impuestos': 'permission:configuracion.gestionar',
  'PUT configuracion/impuestos': 'permission:configuracion.gestionar',
  'POST configuracion/impuestos/programado/anular': 'permission:configuracion.gestionar',
  'POST caja/cierres': 'permission:caja.cerrar',
  'POST importaciones': 'permission:importacion.ejecutar',
  'GET importaciones': 'permission:importacion.ejecutar',
  'GET importaciones/:id': 'permission:importacion.ejecutar',
  'GET importaciones/:id/incidencias': 'permission:importacion.ejecutar',
  'GET importaciones/:id/aplicacion': 'permission:importacion.ejecutar',
  'GET importaciones/:id/reversion': 'permission:importacion.revertir',
  'POST importaciones/:id/ubicaciones': 'permission:importacion.ejecutar',
  'POST importaciones/:id/aplicar': 'permission:importacion.ejecutar',
  'POST importaciones/:id/revertir': 'permission:importacion.revertir',
  'GET configuracion/tipo-cambio': 'permission:tipo_cambio.gestionar',
  'PUT configuracion/tipo-cambio': 'permission:tipo_cambio.gestionar',
  'GET reportes/ventas-del-dia': 'permission:reporte.ver',
  'POST categorias': 'permission:categoria.gestionar',
  'GET categorias': 'permission:producto.ver',
  'PUT categorias/:id/margen-minimo': 'permission:precio.editar',
  'POST marcas': 'permission:marca.gestionar',
  'GET marcas': 'permission:producto.ver',
  'GET configuracion/margen': 'permission:margen.ver',
  'PUT configuracion/margen-global': 'permission:precio.editar',
  'PUT configuracion/alerta-margen': 'permission:configuracion.gestionar',
};

describe('declaración de las rutas de la API', () => {
  it('cada ruta tiene la declaración esperada', async () => {
    const actual = Object.fromEntries(
      (await appRoutes()).map((route) => {
        const access = readRouteAccess(route.handler, route.controller);
        const label = access?.kind === 'permission' ? `permission:${access.key}` : access?.kind;
        return [route.label, label ?? 'SIN DECLARACIÓN'];
      }),
    );
    expect(actual).toEqual(EXPECTED);
  });
});
