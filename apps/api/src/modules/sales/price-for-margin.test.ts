// Alta guiada: precio por margen objetivo y margen por precio, con la fórmula de la venta
// (domain/margin.ts). Valores calculados aparte con decimal.js; nunca con `number`.
import { describe, expect, it } from 'vitest';
import {
  lineMargin,
  money,
  priceForMargin,
  SaleRuleError,
  toMoneyText,
} from './internal/domain/index.js';

const taxes = { iva: '0.13', it: '0.03' };
const price = (cost: string, margin: string) =>
  toMoneyText(priceForMargin({ cost: money(cost), margin: money(margin), taxes }));
const margin = (net: string, cost: string) =>
  toMoneyText(lineMargin({ net: money(net), cost: money(cost), taxes }));

describe('precio por margen objetivo (la fórmula de la venta despejada)', () => {
  it('el ejemplo de CLAUDE.md §3: costo 100 y margen 20 % dan 156,25 (lectura A)', () => {
    expect(price('100', '0.2')).toBe('156.2500');
    expect(margin('156.25', '100')).toBe('0.2000');
  });

  it('con decimales, 4 decimales redondeados hacia arriba', () => {
    // 38,5 ÷ 0,59 = 65,25423728…: mitad hacia arriba daría 65,2542.
    expect(price('38.5', '0.25')).toBe('65.2543');
    // 40,75 ÷ 0,5067 = 80,42234063…
    expect(price('40.75', '0.3333')).toBe('80.4224');
    // 12,3456 ÷ 0,7166 = 17,22802121…
    expect(price('12.3456', '0.1234')).toBe('17.2281');
  });

  it('el margen del precio calculado nunca queda por debajo del objetivo', () => {
    for (const [cost, target] of [
      ['38.5', '0.25'],
      ['40.75', '0.3333'],
      ['12.3456', '0.1234'],
      ['99999.9999', '0.8399'],
    ] as const) {
      const net = priceForMargin({ cost: money(cost), margin: money(target), taxes });
      const got = lineMargin({ net, cost: money(cost), taxes });
      expect(got.gte(money(target)), `${cost} a ${target}`).toBe(true);
      // Y redondeado a 4 decimales es el mismo margen pedido.
      expect(toMoneyText(got)).toBe(toMoneyText(money(target)));
    }
  });

  it('con un costo mínimo el precio sube al siguiente diezmilésimo y el margen queda arriba', () => {
    // 0,0001 ÷ 0,34 = 0,000294…: 0,0003 deja 50,67 %, nunca menos que el 50 % pedido.
    expect(price('0.0001', '0.5')).toBe('0.0003');
    expect(margin('0.0003', '0.0001')).toBe('0.5067');
  });

  it('un margen que con IVA e IT no deja precio posible se rechaza (MARGIN_UNREACHABLE, 422)', () => {
    const attempt = () => price('10', '0.84');
    expect(attempt).toThrow(SaleRuleError);
    try {
      attempt();
    } catch (error) {
      expect((error as SaleRuleError).code).toBe('MARGIN_UNREACHABLE');
      expect((error as SaleRuleError).status).toBe(422);
    }
    // 10 ÷ (1 − 0,16 − 0,8399) = 10 ÷ 0,0001.
    expect(price('10', '0.8399')).toBe('100000.0000');
  });

  it('las cargas son IVA + IT: otras tasas dan otro precio', () => {
    expect(
      toMoneyText(
        priceForMargin({
          cost: money('100'),
          margin: money('0.2'),
          taxes: { iva: '0.13', it: '0' },
        }),
      ),
    ).toBe('149.2538');
  });
});

describe('margen por precio (lineMargin, la misma de la venta)', () => {
  it('con decimales, 4 decimales mitad hacia arriba', () => {
    // (65,26 × 0,84 − 38,5) ÷ 65,26 = 0,25005209…
    expect(margin('65.26', '38.5')).toBe('0.2501');
    // (99,99 × 0,84 − 40,75) ÷ 99,99 = 0,43245924…
    expect(margin('99.99', '40.75')).toBe('0.4325');
  });
});
