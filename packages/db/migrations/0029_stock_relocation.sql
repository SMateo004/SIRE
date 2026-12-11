-- 0029 · Reubicación de un producto (D-07): tipo de movimiento RELOCATION. Una reubicación con stock
-- son dos movimientos del mismo tipo, salida de la zona vieja y entrada en la nueva, por la misma
-- cantidad y al costo promedio vigente. stock_movement_sign_by_type ya acepta cualquier signo
-- distinto de 0 para los tipos que no nombra.
ALTER TYPE "public"."stock_movement_type" ADD VALUE 'RELOCATION';
