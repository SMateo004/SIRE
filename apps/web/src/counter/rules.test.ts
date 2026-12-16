import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/errors';
import {
  boliviaLocalToIso,
  canCloseCash,
  cashAmount,
  canSeeCost,
  canSeePurchaseCost,
  configSections,
  needsEquivalents,
  percentToRate,
  previewRealCosts,
  rateToPercent,
  saleOutcome,
  screensFor,
  canRevertImport,
  canReturnSale,
  canVoidSale,
  importContentType,
  returnableByLine,
  splitMatches,
  totalStock,
} from './rules';

const SELLER = ['producto.ver', 'stock.ver', 'stock.ver_otras_sucursales', 'venta.crear'];
const ADMIN = [
  ...SELLER,
  'producto.ver_costo',
  'producto.crear',
  'producto.editar',
  'compra.crear',
  'compra.registrar_costo',
  'compra.confirmar',
  'compra.recepcionar',
  'venta.bajo_margen',
];

const error = (status: number, code: string) =>
  new ApiError({ status, code, message: `mensaje de ${code}` });

describe('pantallas del mostrador según permisos', () => {
  it('importación con importacion.ejecutar; revertir solo con importacion.revertir', () => {
    expect(screensFor(['importacion.ejecutar']).map((s) => s.path)).toEqual(['/importacion']);
    expect(canRevertImport(['importacion.ejecutar'])).toBe(false);
    expect(canRevertImport(['importacion.revertir'])).toBe(true);
  });

  it('el archivo se sube con el tipo de su extensión', () => {
    expect(importContentType('lote.CSV')).toBe('text/csv');
    expect(importContentType('lote.xlsx')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(importContentType('lote')).toBe('application/octet-stream');
  });

  it('el vendedor ve buscar, venta, cotización y stock; no compra ni productos', () => {
    expect(screensFor(SELLER).map((s) => s.path)).toEqual([
      '/buscar',
      '/venta',
      '/cotizacion',
      '/stock',
    ]);
  });

  it('el admin ve todas', () => {
    expect(screensFor(ADMIN).map((s) => s.path)).toEqual([
      '/buscar',
      '/venta',
      '/cotizacion',
      '/compra',
      '/productos',
      '/stock',
    ]);
  });

  it('compra pide compra.crear, compra.registrar_costo y compra.confirmar juntos', () => {
    const almost = ADMIN.filter((p) => p !== 'compra.confirmar');
    expect(screensFor(almost).map((s) => s.path)).not.toContain('/compra');
  });

  it('compra también pide compra.recepcionar en la sucursal activa, como la API', () => {
    const noReceive = ADMIN.filter((p) => p !== 'compra.recepcionar');
    expect(screensFor(noReceive).map((s) => s.path)).not.toContain('/compra');
    expect(screensFor(ADMIN).map((s) => s.path)).toContain('/compra');
  });

  it('productos con producto.crear o con producto.editar', () => {
    expect(screensFor(['producto.ver', 'producto.editar']).map((s) => s.path)).toContain(
      '/productos',
    );
    expect(screensFor(['producto.ver', 'producto.crear']).map((s) => s.path)).toContain(
      '/productos',
    );
    expect(screensFor(['producto.ver']).map((s) => s.path)).not.toContain('/productos');
  });

  it('sin producto.ver no hay búsqueda, venta ni cotización', () => {
    expect(screensFor(['stock.ver', 'venta.crear']).map((s) => s.path)).toEqual(['/stock']);
  });

  it('el costo real de la compra también con compra.registrar_costo (CLAUDE.md §4, C-7)', () => {
    expect(canSeePurchaseCost(['compra.registrar_costo'])).toBe(true);
    expect(canSeePurchaseCost(['producto.ver_costo'])).toBe(true);
    expect(canSeePurchaseCost(['compra.crear', 'compra.recepcionar', 'margen.ver'])).toBe(false);
    // Fuera de la compra no abre nada.
    expect(canSeeCost(['compra.registrar_costo'])).toBe(false);
  });

  it('el costo solo con producto.ver_costo', () => {
    expect(canSeeCost(SELLER)).toBe(false);
    expect(canSeeCost([...SELLER, 'compra.registrar_costo', 'margen.ver'])).toBe(false);
    expect(canSeeCost(ADMIN)).toBe(true);
  });
});

describe('anular o devolver', () => {
  it('la pantalla pide venta.crear y además venta.anular o venta.devolver', () => {
    const paths = (p: string[]) => screensFor(p).map((s) => s.path);
    expect(paths(SELLER)).not.toContain('/ventas');
    expect(paths([...SELLER, 'venta.anular'])).toContain('/ventas');
    expect(paths([...SELLER, 'venta.devolver'])).toContain('/ventas');
    // Sin venta.crear no se puede buscar la venta por su número.
    expect(paths(['venta.anular', 'venta.devolver'])).not.toContain('/ventas');
    expect(canVoidSale(['venta.anular'])).toBe(true);
    expect(canVoidSale(['venta.devolver'])).toBe(false);
    expect(canReturnSale(['venta.devolver'])).toBe(true);
    expect(canReturnSale(['venta.anular'])).toBe(false);
  });

  it('lo que queda por devolver resta todas las devoluciones de cada línea', () => {
    const sale = {
      lines: [
        { id: 'l1', quantity: 4 },
        { id: 'l2', quantity: 1 },
      ],
      returns: [
        { items: [{ saleItemId: 'l1', quantity: 1 }] },
        {
          items: [
            { saleItemId: 'l1', quantity: 2 },
            { saleItemId: 'l2', quantity: 1 },
          ],
        },
      ],
    };
    expect(Object.fromEntries(returnableByLine(sale))).toEqual({ l1: 1, l2: 0 });
  });
});

describe('configuración y caja', () => {
  it('cerrar la caja pide caja.cerrar; reporte.ver no alcanza', () => {
    expect(canCloseCash(['caja.cerrar'])).toBe(true);
    expect(canCloseCash(['reporte.ver', 'venta.crear'])).toBe(false);
  });

  it('el efectivo contado se escribe con coma o punto y viaja con 2 decimales', () => {
    expect(cashAmount('90')).toBe('90.00');
    expect(cashAmount('1.234,5')).toBe('1234.50');
    expect(cashAmount('1234.50')).toBe('1234.50');
    expect(cashAmount(' 007,1 ')).toBe('7.10');
    for (const bad of ['', '-1', '12,345', 'abc', '1.2.3']) expect(cashAmount(bad), bad).toBeNull();
  });

  it('la fecha de vigencia se toma en hora de Bolivia (-04:00), sea cual sea la zona de la PC', () => {
    expect(boliviaLocalToIso('2026-12-01T08:00')).toBe('2026-12-01T08:00:00-04:00');
    expect(boliviaLocalToIso('')).toBeNull();
    expect(boliviaLocalToIso('2026-12-01')).toBeNull();
    expect(boliviaLocalToIso('mañana')).toBeNull();
  });

  it('configuración con configuracion.gestionar, tipo_cambio.gestionar o precio.editar', () => {
    for (const p of ['configuracion.gestionar', 'tipo_cambio.gestionar', 'precio.editar']) {
      expect(
        screensFor([p]).map((s) => s.path),
        p,
      ).toEqual(['/configuracion']);
    }
    expect(screensFor(SELLER).map((s) => s.path)).not.toContain('/configuracion');
  });

  it('caja del día con reporte.ver', () => {
    expect(screensFor(['reporte.ver']).map((s) => s.path)).toEqual(['/caja']);
    expect(screensFor(SELLER).map((s) => s.path)).not.toContain('/caja');
  });

  it('cada sección de configuración pide su permiso; leer márgenes pide margen.ver', () => {
    const none = {
      margins: false,
      alertSwitch: false,
      taxes: false,
      rules: false,
      exchangeRate: false,
    };
    expect(configSections([])).toEqual(none);
    expect(configSections(['precio.editar'])).toEqual(none);
    expect(configSections(['precio.editar', 'margen.ver'])).toEqual({ ...none, margins: true });
    expect(configSections(['configuracion.gestionar'])).toEqual({
      ...none,
      taxes: true,
      rules: true,
    });
    expect(configSections(['configuracion.gestionar', 'margen.ver'])).toEqual({
      ...none,
      alertSwitch: true,
      taxes: true,
      rules: true,
    });
    expect(configSections(['tipo_cambio.gestionar'])).toEqual({ ...none, exchangeRate: true });
  });
});

describe('resultado de una venta y alerta de margen', () => {
  it('completada sobre el mínimo: lista', () => {
    expect(saleOutcome({ sale: { belowMinimum: false } })).toEqual({ kind: 'DONE' });
  });

  it('completada bajo el mínimo con el interruptor apagado: alerta, pero queda registrada', () => {
    expect(saleOutcome({ sale: { belowMinimum: true } })).toEqual({ kind: 'DONE_BELOW_MARGIN' });
  });

  it('interruptor encendido sin permiso: hace falta un administrador', () => {
    expect(saleOutcome({ error: error(403, 'BELOW_MARGIN_AUTHORIZATION_REQUIRED') })).toEqual({
      kind: 'NEEDS_ADMIN',
    });
  });

  it('interruptor encendido con permiso: pide el motivo', () => {
    expect(saleOutcome({ error: error(422, 'BELOW_MARGIN_REASON_REQUIRED') })).toEqual({
      kind: 'NEEDS_REASON',
    });
  });

  it('cualquier otro error se muestra con el mensaje de la API', () => {
    expect(saleOutcome({ error: error(409, 'INSUFFICIENT_STOCK') })).toEqual({
      kind: 'ERROR',
      message: 'mensaje de INSUFFICIENT_STOCK',
    });
    expect(saleOutcome({ error: error(403, 'FORBIDDEN') })).toEqual({
      kind: 'ERROR',
      message: 'mensaje de FORBIDDEN',
    });
  });

  it('un error que no es de la API no muestra su texto', () => {
    expect(saleOutcome({ error: new Error('detalle interno') })).toEqual({
      kind: 'ERROR',
      message: 'No se pudo registrar la venta. Vuelve a intentarlo.',
    });
  });
});

describe('resultados de búsqueda', () => {
  const item = (match: 'EXACT' | 'PARTIAL', id: string) => ({ match, id });

  it('separa exactas y parciales, en el orden recibido', () => {
    const { exact, partial } = splitMatches([
      item('EXACT', 'a'),
      item('EXACT', 'b'),
      item('PARTIAL', 'c'),
    ]);
    expect(exact.map((i) => i.id)).toEqual(['a', 'b']);
    expect(partial.map((i) => i.id)).toEqual(['c']);
  });

  it('el stock total suma las sucursales visibles', () => {
    expect(totalStock({ stock: [{ quantity: '2.000' }, { quantity: '3.000' }] })).toBe(5);
    expect(totalStock({ stock: [] })).toBe(0);
  });

  it('equivalentes solo si no hay stock en ninguna sucursal y el producto los tiene', () => {
    expect(needsEquivalents({ stock: [{ quantity: '0.000' }], hasEquivalents: true })).toBe(true);
    expect(needsEquivalents({ stock: [{ quantity: '1.000' }], hasEquivalents: true })).toBe(false);
    expect(needsEquivalents({ stock: [{ quantity: '0.000' }], hasEquivalents: false })).toBe(false);
  });
});

describe('vista previa del costo real de la compra', () => {
  it('prorratea con la misma regla que la API (mayor resto) y divide por la cantidad', () => {
    expect(
      previewRealCosts(
        [
          { quantity: '10', unitCost: '1' },
          { quantity: '20', unitCost: '1' },
          { quantity: '10', unitCost: '1' },
        ],
        [{ amount: '0.10', allocation: 'BY_VALUE' }],
      ),
    ).toEqual(['1.0030', '1.0025', '1.0020']);
  });

  it('sin costos adicionales, el costo real es el de compra', () => {
    expect(previewRealCosts([{ quantity: '4', unitCost: '12.5' }], [])).toEqual(['12.5000']);
  });

  it('con un dato inválido o incompleto no hay vista previa', () => {
    expect(previewRealCosts([{ quantity: '', unitCost: '1' }], [])).toBeNull();
    expect(previewRealCosts([{ quantity: '2', unitCost: 'x' }], [])).toBeNull();
    expect(
      previewRealCosts([{ quantity: '2', unitCost: '1' }], [{ amount: '', allocation: 'BY_UNIT' }]),
    ).toBeNull();
  });
});

describe('margen mínimo en porcentaje', () => {
  it('el porcentaje se envía como tasa con 4 decimales, como pide la API', () => {
    expect(percentToRate('25')).toBe('0.2500');
    expect(percentToRate('12.5')).toBe('0.1250');
    expect(percentToRate('0')).toBe('0.0000');
    expect(percentToRate('99.99')).toBe('0.9999');
  });

  it('fuera de 0 a 99,99 % o con más de 2 decimales no hay tasa', () => {
    for (const bad of ['100', '120', '-1', '12.345', 'abc', '']) {
      expect(percentToRate(bad), bad).toBeNull();
    }
  });

  it('la tasa guardada se muestra como porcentaje sin ceros de más', () => {
    expect(rateToPercent('0.2500')).toBe('25');
    expect(rateToPercent('0.1250')).toBe('12.5');
    // Un precio bajo el costo deja un margen negativo: se muestra, no rompe la pantalla.
    expect(rateToPercent('-0.0489')).toBe('-4.89');
  });
});
