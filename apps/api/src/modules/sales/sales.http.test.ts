import 'reflect-metadata';
import {
  type CanActivate,
  type ExecutionContext,
  Global,
  Injectable,
  Module,
  UnauthorizedException,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { PermissionKey } from '@sisrep/shared';
import type { FastifyRequest } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configureApp, createAdapter } from '../../app.js';
import { AuditModule } from '../../infra/audit/index.js';
import { DATABASE } from '../../infra/database/index.js';
import { createLogger } from '../../infra/logging/index.js';
import { testAppConfig } from '../../testing/app-config.js';
import { sensitiveKeysIn } from '../../testing/sensitive-audit.js';
import { AccessModule, PermissionGuard, PermissionService } from '../access/index.js';
import { StockService } from '../inventory/index.js';
import { SalesModule } from './index.js';
import { MemorySalesStore } from './internal/memory/memory-store.js';
import { SALES_CLOCK, SALES_UNIT_OF_WORK } from './internal/ports.js';

const ORG = '0193a000-0000-7000-8000-000000000001';
const BR1 = '0193a000-0000-7000-8000-0000000000b1';
const BR2 = '0193a000-0000-7000-8000-0000000000b2';
const P_A = '0193a000-0000-7000-8000-00000000000a';
const P_B = '0193a000-0000-7000-8000-00000000000b';
const LOC_A = '0193a000-0000-7000-8000-0000000001a1';
const LOC_B = '0193a000-0000-7000-8000-0000000001b1';
const LOC_A2 = '0193a000-0000-7000-8000-0000000002a1';

const SELL: PermissionKey[] = ['venta.crear'];
const USERS: Record<string, { id: string; branchId: string | null; perms: PermissionKey[] }> = {
  vendedor: { id: '0193a000-0000-7000-8000-0000000000e1', branchId: BR1, perms: SELL },
  // margen.ver sin producto.ver_costo: tampoco ve el margen (pedido del responsable).
  'vendedor-margen': {
    id: '0193a000-0000-7000-8000-0000000000e2',
    branchId: BR1,
    perms: [...SELL, 'margen.ver'],
  },
  admin: {
    id: '0193a000-0000-7000-8000-0000000000ad',
    branchId: BR1,
    perms: [
      ...SELL,
      'venta.descuento',
      'venta.bajo_margen',
      'venta.anular',
      'venta.devolver',
      'producto.ver_costo',
      'margen.ver',
    ],
  },
  'sin-permisos': { id: '0193a000-0000-7000-8000-0000000000e3', branchId: BR1, perms: [] },
};

// Sustituye la sesión real (JWT contra la base) por un usuario elegido con una cabecera.
@Injectable()
class HeaderAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const user = USERS[String(request.headers['x-test-user'])];
    if (!user) throw new UnauthorizedException();
    request.auth = {
      account: { id: user.id, organizationId: ORG },
      branchId: user.branchId,
      sessionId: 'test-session',
      scope: 'full',
      mfaVerifiedAt: null,
    } as unknown as NonNullable<FastifyRequest['auth']>;
    return true;
  }
}

const fakePermissions = {
  has: (account: { id: string }, key: PermissionKey, branchId?: string | null) => {
    const user = Object.values(USERS).find((u) => u.id === account.id);
    if (!user) return Promise.resolve(false);
    // Los permisos de sucursal valen solo en la sucursal del usuario.
    if (branchId !== undefined && branchId !== user.branchId) return Promise.resolve(false);
    return Promise.resolve(user.perms.includes(key));
  },
};

// InventoryModule llega con SalesModule: sus controladores piden la base y la auditoría, que aquí no
// se usan (la unidad de trabajo en memoria reemplaza al kardex).
@Global()
@Module({
  providers: [{ provide: DATABASE, useValue: {} }],
  exports: [DATABASE],
})
class NoDatabaseModule {}

@Module({
  imports: [NoDatabaseModule, AuditModule, AccessModule, SalesModule],
  providers: [
    { provide: APP_GUARD, useClass: HeaderAuthGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
  ],
})
class SalesHttpTestModule {}

let app: NestFastifyApplication;
let store: MemorySalesStore;

beforeAll(async () => {
  const config = testAppConfig({ logLevel: 'error' });
  const logger = createLogger(config);
  store = new MemorySalesStore();
  const moduleRef = await Test.createTestingModule({ imports: [SalesHttpTestModule] })
    .overrideProvider(PermissionService)
    .useValue(fakePermissions)
    // El kardex real no se usa: la unidad de trabajo en memoria lo reemplaza.
    .overrideProvider(StockService)
    .useValue({})
    .overrideProvider(SALES_UNIT_OF_WORK)
    .useValue(store)
    .overrideProvider(SALES_CLOCK)
    .useValue({ now: () => new Date('2026-11-17T15:00:00Z') })
    .compile();
  app = await configureApp(
    moduleRef.createNestApplication<NestFastifyApplication>(createAdapter(logger)),
    logger,
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  const product = (id: string, sku: string, price: string) => ({
    id,
    sku,
    name: `Repuesto ${sku}`,
    categoryId: null,
    status: 'ACTIVE' as const,
    priceStatus: 'SELLABLE' as const,
    price,
  });
  store.addProduct(ORG, product(P_A, 'A-1', '100'));
  store.addProduct(ORG, product(P_B, 'B-1', '50'));
  store.setStock(ORG, BR1, P_A, { locationId: LOC_A, available: 100, unitCost: '40' });
  store.setStock(ORG, BR1, P_B, { locationId: LOC_B, available: 100, unitCost: '45' });
  store.setStock(ORG, BR2, P_A, { locationId: LOC_A2, available: 0, unitCost: '40' });
  store.setPolicies(ORG, [{ level: 'GLOBAL', refId: null, minMargin: '0.2000' }]);
});

function call(user: string, method: 'GET' | 'POST', url: string, payload?: unknown) {
  return app.inject({
    method,
    url: `/api/v1/${url}`,
    headers: { 'x-test-user': user },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });
}

const saleBody = (productId = P_A, quantity = 1, amount = '100') => ({
  lines: [{ productId, quantity }],
  payment: { method: 'CASH', amount },
});

describe('POST /ventas', () => {
  it('201 con la venta; el vendedor no ve costo ni margen en ninguna parte', async () => {
    const res = await call('vendedor', 'POST', 'ventas', saleBody());
    expect(res.statusCode).toBe(201);
    const body = res.json<Record<string, unknown>>();
    expect(body).toMatchObject({
      number: 1,
      status: 'COMPLETED',
      totals: { total: '100.0000' },
    });
    expect(sensitiveKeysIn(body)).toEqual([]);
    expect(JSON.stringify(body)).not.toContain('40.0000');
  });

  it('con margen.ver pero sin producto.ver_costo tampoco ve el margen', async () => {
    const res = await call('vendedor-margen', 'POST', 'ventas', saleBody());
    expect(res.statusCode).toBe(201);
    expect(sensitiveKeysIn(res.json())).toEqual([]);
  });

  it('el semáforo bajo el mínimo sí lo ve el vendedor', async () => {
    const res = await call('vendedor', 'POST', 'ventas', saleBody(P_B, 1, '50'));
    expect(res.json()).toMatchObject({ belowMinimum: true, lines: [{ belowMinimum: true }] });
  });

  it('con producto.ver_costo y margen.ver ve costo y margen', async () => {
    const res = await call('admin', 'POST', 'ventas', saleBody());
    expect(res.json()).toMatchObject({
      lines: [
        {
          unitCost: '40.0000',
          cost: '40.0000',
          margin: '0.4400',
          minMargin: '0.2000',
          minMarginLevel: 'GLOBAL',
        },
      ],
    });
  });

  it('el dinero viaja como texto: un número es 422', async () => {
    const res = await call('vendedor', 'POST', 'ventas', {
      lines: [{ productId: P_A, quantity: 1 }],
      payment: { method: 'CASH', amount: 100 },
    });
    expect(res.statusCode).toBe(422);
  });

  it('cantidad no entera, campo desconocido o producto que no es UUID: 422', async () => {
    for (const body of [
      { lines: [{ productId: P_A, quantity: 1.5 }], payment: { method: 'CASH', amount: '200' } },
      { ...saleBody(), extra: true },
      saleBody('no-es-uuid'),
    ]) {
      expect((await call('vendedor', 'POST', 'ventas', body)).statusCode).toBe(422);
    }
  });

  it('sin venta.crear: 403', async () => {
    expect((await call('sin-permisos', 'POST', 'ventas', saleBody())).statusCode).toBe(403);
  });

  it('una regla de venta incumplida responde con su código y un mensaje en español', async () => {
    const res = await call('vendedor', 'POST', 'ventas', saleBody(P_A, 1000, '100000'));
    expect(res.statusCode).toBe(409);
    const error = res.json<{ error: { code: string; message: string } }>().error;
    expect(error.code).toBe('INSUFFICIENT_STOCK');
    expect(error.message).toMatch(/^Stock insuficiente de Repuesto A-1/);
  });
});

describe('GET /ventas/:id, anular y devolver', () => {
  async function newSale(user = 'vendedor', quantity = 2) {
    const res = await call(user, 'POST', 'ventas', saleBody(P_A, quantity, String(100 * quantity)));
    return res.json<{ id: string; lines: { id: string }[] }>();
  }

  it('GET devuelve la venta sin costos para el vendedor; un id inexistente es 404', async () => {
    const sale = await newSale();
    const res = await call('vendedor', 'GET', `ventas/${sale.id}`);
    expect(res.statusCode).toBe(200);
    expect(sensitiveKeysIn(res.json())).toEqual([]);
    expect((await call('vendedor', 'GET', `ventas/${ORG}`)).statusCode).toBe(404);
    expect((await call('vendedor', 'GET', 'ventas/no-es-uuid')).statusCode).toBe(422);
  });

  it('GET /ventas?numero= encuentra la venta por su número; uno que no existe es 404', async () => {
    const sale = await newSale();
    const { number } = (await call('vendedor', 'GET', `ventas/${sale.id}`)).json<{
      number: number;
    }>();
    const res = await call('vendedor', 'GET', `ventas?numero=${number}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: sale.id, number, returns: [] });
    expect(sensitiveKeysIn(res.json())).toEqual([]);
    expect((await call('vendedor', 'GET', 'ventas?numero=999999')).statusCode).toBe(404);
    expect((await call('vendedor', 'GET', 'ventas?numero=0')).statusCode).toBe(422);
    expect((await call('vendedor', 'GET', 'ventas?numero=abc')).statusCode).toBe(422);
    expect((await call('vendedor', 'GET', 'ventas')).statusCode).toBe(422);
  });

  it('anular: 200; la segunda vez 409; sin venta.anular 403; sin motivo 422', async () => {
    const sale = await newSale();
    expect(
      (await call('vendedor', 'POST', `ventas/${sale.id}/anular`, { reason: 'x' })).statusCode,
    ).toBe(403);
    expect((await call('admin', 'POST', `ventas/${sale.id}/anular`, {})).statusCode).toBe(422);
    const first = await call('admin', 'POST', `ventas/${sale.id}/anular`, {
      reason: 'error de cobro',
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ status: 'VOIDED', voided: { reason: 'error de cobro' } });
    const second = await call('admin', 'POST', `ventas/${sale.id}/anular`, { reason: 'otra vez' });
    expect(second.statusCode).toBe(409);
    expect(second.json()).toMatchObject({ error: { code: 'SALE_ALREADY_VOIDED' } });
  });

  it('devolver: 200 con la devolución; repone en la ubicación indicada', async () => {
    const sale = await newSale('admin', 2);
    const res = await call('admin', 'POST', `ventas/${sale.id}/devolver`, {
      items: [{ saleItemId: sale.lines[0]!.id, quantity: 1 }],
      reason: 'no le sirvió',
      branchId: BR1,
      locationId: LOC_A,
      refundMethod: 'TRANSFER',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      returns: [
        { refundTotal: '100.0000', locationId: LOC_A, branchId: BR1, refundMethod: 'TRANSFER' },
      ],
    });
    expect(store.movements.at(-1)).toMatchObject({
      type: 'SALE_RETURN',
      locationId: LOC_A,
      quantity: 1,
    });
  });
});

describe('cotizaciones', () => {
  it('crear, listar, imprimir en HTML y convertir en venta', async () => {
    const created = await call('vendedor', 'POST', 'cotizaciones', {
      lines: [{ productId: P_A, quantity: 3 }],
    });
    expect(created.statusCode).toBe(201);
    const quote = created.json<{ id: string; number: number }>();
    expect(quote).toMatchObject({ status: 'OPEN', totals: { total: '300.0000' } });

    const list = await call('vendedor', 'GET', 'cotizaciones?limit=5');
    expect(list.statusCode).toBe(200);
    expect(list.json<{ items: { id: string }[] }>().items.map((q) => q.id)).toContain(quote.id);

    const printed = await call('vendedor', 'GET', `cotizaciones/${quote.id}/imprimir`);
    expect(printed.statusCode).toBe(200);
    expect(printed.headers['content-type']).toMatch(/^text\/html; charset=utf-8/);
    expect(printed.headers['content-security-policy']).toContain("default-src 'none'");
    expect(printed.body).toContain(`Cotización N.º ${quote.number}`);
    expect(printed.body).toContain('Bs 300,00');
    expect(printed.body).not.toMatch(/costo|margen|<script/i);

    const converted = await call('vendedor', 'POST', `cotizaciones/${quote.id}/convertir`, {
      payment: { method: 'QR', amount: '300' },
    });
    expect(converted.statusCode).toBe(201);
    expect(converted.json()).toMatchObject({ quoteId: quote.id, status: 'COMPLETED' });
    expect(sensitiveKeysIn(converted.json())).toEqual([]);
  });

  it('listar valida el límite', async () => {
    expect((await call('vendedor', 'GET', 'cotizaciones?limit=0')).statusCode).toBe(422);
    expect((await call('vendedor', 'GET', 'cotizaciones?limit=abc')).statusCode).toBe(422);
  });
});
