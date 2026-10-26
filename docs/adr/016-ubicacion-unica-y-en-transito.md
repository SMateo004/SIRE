# ADR-016: Ubicación única por producto y sucursal, y EN_TRÁNSITO

- **Estado**: Aceptado (2026-10-26, HITO 1). Fija las bases del ADR-003 (stock por kardex), que todavía no está escrito y deberá respetarlo.
- **Relacionado**: `CLAUDE.md` §3 y §6; `PLAN_DE_TRABAJO.md` D-07 y §3.2; `FLUJOS.md` F6 y F9

## Contexto

El dueño decidió que cada producto tiene **una sola zona** de estante por sucursal, salvo que se cambie (D-07). Los documentos ya ponían `ubicacion_id` en cada movimiento de kardex y una ubicación virtual EN_TRÁNSITO para lo enviado y no recibido. Falta decidir cómo conviven las dos cosas antes de crear las tablas de stock (HITO 5).

## Decisión

1. **`product_branch`** (conceptual `producto_sucursal`): `product_id`, `branch_id`, `location_id` NOT NULL, con `UNIQUE (product_id, branch_id)`. Muchos productos pueden compartir una `location`; un producto tiene una sola por sucursal.
2. **El movimiento conserva `location_id`** (NOT NULL), por trazabilidad: dice dónde estaba la mercadería en ese momento.
3. **Saldo operativo:** `stock_balance` sigue siendo por (producto, sucursal, ubicación) y derivado del kardex. La única ubicación válida en una sucursal es la zona de `product_branch` o la `IN_TRANSIT` de esa sucursal. Por eso cada (producto, sucursal) tiene **a lo sumo una fila real con cantidad distinta de cero, más EN_TRÁNSITO**. Tras una reubicación puede quedar la fila de la zona vieja con cantidad 0, como historia; nunca con stock.
4. **La regla se cumple en un solo lugar:** `StockService` rechaza un movimiento a otra ubicación de la sucursal. Una restricción en la base (trigger o FK compuesta) se evalúa al escribir ADR-003.
5. **Reubicación = movimiento `RELOCATION`:** salida de la zona vieja más entrada en la nueva, y actualización de `product_branch`, todo en una transacción. Requiere `stock.reubicar` y motivo, queda auditada y no cambia el total de la sucursal. Nunca es la edición de un campo.
6. **Sin zona no hay stock:** no se carga stock (importación, compra, transferencia recibida) de un producto que no tiene fila en `product_branch` para esa sucursal. La recepción puede crear la fila pidiendo la zona.

## Alternativas descartadas

- **Varias ubicaciones por producto:** contradice D-07 y complica la venta ("¿de qué estante sale?").
- **La ubicación como campo editable del producto, sin movimiento:** pierde trazabilidad y rompe "stock = suma de movimientos".
- **Sacar `location_id` del movimiento:** el saldo por EN_TRÁNSITO dejaría de derivarse del kardex.

## Consecuencias

- Un producto con mucho stock que no cabe en una zona no tiene solución en el MVP; la "zona de desborde" va al backlog (riesgo aceptado en `PLAN_DE_TRABAJO.md` §6).
- La venta descuenta siempre de la zona del producto; no hay que elegir ubicación en el mostrador.

## Verificación

- Integración: un segundo `product_branch` para el mismo (producto, sucursal) falla por unicidad.
- Integración: un movimiento a una ubicación que no es la zona ni IN_TRANSIT es rechazado.
- Property-based: tras secuencias aleatorias de entradas, salidas, transferencias y reubicaciones, saldo = suma de movimientos y, por (producto, sucursal), a lo sumo una fila real con cantidad distinta de cero más EN_TRÁNSITO.
