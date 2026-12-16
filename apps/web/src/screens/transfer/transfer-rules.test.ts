import { describe, expect, it } from 'vitest';
import { receiveProblems, requestMissing, sendQuantityError } from './transfer-rules';

describe('guía de transferencias', () => {
  it('solicitar: falta el origen, un repuesto o una cantidad entera mayor que 0', () => {
    expect(requestMissing('', [])).toEqual(['La sucursal de origen', 'Al menos un repuesto']);
    expect(
      requestMissing('sc1', [
        { name: 'Bujía', quantity: '0' },
        { name: 'Filtro', quantity: '2,5' },
        { name: 'Aceite', quantity: '3' },
      ]),
    ).toEqual([
      'Una cantidad entera mayor que 0 de Bujía',
      'Una cantidad entera mayor que 0 de Filtro',
    ]);
    expect(requestMissing('sc1', [{ name: 'Aceite', quantity: '3' }])).toEqual([]);
  });

  it('enviar: de 1 al pedido, nunca más', () => {
    expect(sendQuantityError('Bujía', '6', '6')).toBeNull();
    expect(sendQuantityError('Bujía', '1', '6')).toBeNull();
    expect(sendQuantityError('Bujía', '7', '6')).toMatch(/entre 1 y 6/);
    expect(sendQuantityError('Bujía', '0', '6')).toMatch(/entre 1 y 6/);
    expect(sendQuantityError('Bujía', '', '6')).toMatch(/entre 1 y 6/);
  });

  it('recibir: de 0 a lo enviado, y con diferencia pide el motivo', () => {
    const line = { name: 'Bujía', sent: '6', quantity: '6', reason: '' };
    expect(receiveProblems([line])).toEqual([]);
    expect(receiveProblems([{ ...line, quantity: '7' }])).toEqual([
      'La cantidad recibida de Bujía tiene que ser un entero entre 0 y 6.',
    ]);
    expect(receiveProblems([{ ...line, quantity: '4' }])).toEqual([
      'Escribe por qué llegó menos de Bujía.',
    ]);
    expect(receiveProblems([{ ...line, quantity: '0', reason: 'No llegó la caja' }])).toEqual([]);
    expect(receiveProblems([{ ...line, quantity: 'x' }])).toHaveLength(1);
  });
});
