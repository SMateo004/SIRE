import { z } from 'zod';

// Dinero como texto, hasta 4 decimales (ADR-004 y V-2), mayor que cero. Lo usan el precio aprobado
// y el alta de producto en un paso.
export const priceText = z
  .string()
  .regex(/^\d{1,14}(\.\d{1,4})?$/, 'Precio con punto decimal y hasta 4 decimales, como texto')
  .refine((value) => !/^0+(\.0+)?$/.test(value), 'El precio tiene que ser mayor que cero');
