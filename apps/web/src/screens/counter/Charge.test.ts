import { describe, expect, it } from 'vitest';
import { EMPTY_PAYMENT, paymentBody } from './Charge';

describe('cuerpo del pago', () => {
  it('sin tocar el monto viaja el total exacto, no el que se muestra redondeado', () => {
    expect(paymentBody(EMPTY_PAYMENT, '73.1482').payment.amount).toBe('73.1482');
  });

  it('lo escrito con coma viaja con punto', () => {
    expect(paymentBody({ ...EMPTY_PAYMENT, amount: ' 150,5 ' }, '100').payment.amount).toBe(
      '150.50',
    );
    expect(paymentBody({ ...EMPTY_PAYMENT, amount: '1.234,50' }, '100').payment.amount).toBe(
      '1234.50',
    );
  });

  it('lo que no es un importe viaja tal cual: la API lo rechaza con su mensaje', () => {
    expect(paymentBody({ ...EMPTY_PAYMENT, amount: 'cien' }, '100').payment.amount).toBe('cien');
  });
});
