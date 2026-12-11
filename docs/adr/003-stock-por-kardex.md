# ADR-003: Stock por kardex

- **Estado**: Aceptado (escrito el 2026-12-08, a partir de lo implementado en las migraciones 0014, 0029 y 0030 y en `StockService`). Las bases ya las fijaba ADR-016.
- **Relacionado**: `CLAUDE.md` §3 y §6; ADR-001, ADR-004, ADR-007, ADR-016, ADR-017 (transferencias)

## Contexto

`CLAUDE.md` §3: el stock es la suma de movimientos inmutables, nunca un número editable; cada movimiento lleva usuario, fecha y motivo, y la ubicación es obligatoria. Faltaba el ADR que dijera cómo se garantiza en la base y en el servicio. Este ADR describe lo que existe, no una propuesta.

## Decisión

1. **`stock_movement` es el kardex.** Cada fila lleva tipo, producto, sucursal, `location_id` (NOT NULL), cantidad con signo, costo unitario, `reason` (CHECK: no vacío), referencia, usuario y fecha. La app (`app_rw`) tiene `REVOKE UPDATE, DELETE, TRUNCATE` y hay triggers que rechazan ambos; una corrección es otro movimiento. Una anulación es un movimiento `CANCELLATION` que apunta al original (`reverses_movement_id`, único: un movimiento se revierte una sola vez).
2. **Tipos** (`stock_movement_type`, 11 valores): `PURCHASE_ENTRY`, `SALE_EXIT`, `ADJUSTMENT`, `RETURN`, `CANCELLATION` (0014), `RELOCATION` (0029) y `TRANSFER_OUT`, `TRANSIT_IN`, `TRANSIT_OUT`, `TRANSFER_IN` (0030). Un CHECK liga el signo al tipo (entradas positivas, `SALE_EXIT` negativa).
3. **`stock_balance` es derivado.** Lo escribe solo el trigger `stock_movement_apply` (`SECURITY DEFINER`, como `app_owner`); `app_rw` puede leerlo pero no insertarlo ni cambiarlo. Una restricción `stock_balance_not_negative` (cantidad >= 0) hace fallar una salida que lo dejaría negativo, también con dos transacciones a la vez: la segunda espera el cerrojo de la fila y ve el saldo ya descontado. El saldo es la suma de movimientos por (producto, sucursal, ubicación); los tests de integración comprueban esa igualdad después de las carreras (`cross-race.int.test.ts`).
4. **Todo movimiento pasa por `StockService.recordMovement`**, dentro de la transacción de quien lo pide: bloquea la fila `product_cost` del producto y la sucursal (`SELECT … FOR UPDATE`), resuelve la ubicación única (ADR-016), comprueba el saldo antes de una salida, inserta el movimiento y, en una entrada con costo, recalcula el promedio ponderado (ADR-004) y deja `cost_history`. Una operación con varios productos los bloquea antes en orden fijo (`lockProducts`, orden por id) para que dos operaciones no se bloqueen en cruz.
5. **Stock disponible** (`stockOf`) suma solo ubicaciones de tipo `ZONE`; lo que está en una ubicación `IN_TRANSIT` no se vende ni cuenta en ninguna sucursal (ADR-016, ADR-017).
6. **Costo de cada movimiento**: la compra lleva su costo real; la salida de venta, el promedio vigente; la anulación, el del movimiento original; el ajuste, el promedio (solo la primera entrada de un producto sin costo lleva uno propio: no se carga stock sin costo).

## Alternativas descartadas

- **Saldo como columna editable:** rompe «stock = suma de movimientos» y la trazabilidad.
- **Saldo calculado solo al leer (sin `stock_balance`):** cada venta tendría que sumar todo el kardex del producto; con el saldo derivado la comprobación de «no negativo» es una restricción de la base.
- **Que la aplicación escriba el saldo:** un error de código dejaría saldo y kardex distintos. Con el trigger, los dos cambian juntos o ninguno.

## Consecuencias

- Todo ajuste de inventario exige motivo y deja movimiento y auditoría; no hay «editar stock».
- Los movimientos de una misma pareja producto-sucursal se serializan: es la garantía contra la venta doble de la última unidad, a costa de esperar el cerrojo.
- Agregar un tipo de movimiento exige una migración (`ALTER TYPE … ADD VALUE`: el valor nuevo no se usa en la misma migración) y revisar el CHECK de signo.

## Verificación

`inventory-purchases.int.test.ts`, `sales.postgres.int.test.ts`, `transfers.int.test.ts` y `cross-race.int.test.ts` (saldo = suma de movimientos, última unidad con dos ventas simultáneas, 15 pares de operaciones cruzadas). Corridos en PostgreSQL 16 en la PC de desarrollo (`docs/informes/oleada-5.md`); la integración sobre PostgreSQL 17 de Windows se corrió en la Oleada 4. No se corrió sobre la imagen `postgres:17-alpine` del CI.
