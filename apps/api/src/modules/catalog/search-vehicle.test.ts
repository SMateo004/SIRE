import { describe, expect, it } from 'vitest';
import { foldSearchText, restWithoutVehicle } from './internal/search.service.js';

// PD-15: lo que queda del texto cuando se reconoce un vehículo. Sin base de datos.
describe('vehículo en el texto de búsqueda', () => {
  it('pliega el texto: minúsculas, sin tildes ni signos', () => {
    expect(foldSearchText('  Bujía COROLLA-2010, filtro ')).toBe('bujia corolla 2010 filtro');
  });

  it('quita el modelo, la marca y el año; deja el resto en orden', () => {
    const corolla = { make: 'Toyota', model: 'Corolla' };
    expect(restWithoutVehicle('corolla 2010 filtro aceite', corolla, 2010)).toBe('filtro aceite');
    expect(restWithoutVehicle('filtro toyota corolla aceite', corolla, null)).toBe('filtro aceite');
    expect(restWithoutVehicle('corolla 2010', corolla, 2010)).toBe('');
    // Un número que no es el año queda (por ejemplo, una medida).
    expect(restWithoutVehicle('corolla 2010 disco 280', corolla, 2010)).toBe('disco 280');
  });

  it('un modelo de varias palabras se quita entero y solo donde aparece completo', () => {
    const landCruiser = { make: 'Toyota', model: 'Land Cruiser' };
    expect(restWithoutVehicle('amortiguador land cruiser 2005', landCruiser, 2005)).toBe(
      'amortiguador',
    );
    expect(restWithoutVehicle('land rover cruiser', landCruiser, null)).toBe('land rover cruiser');
  });
});
