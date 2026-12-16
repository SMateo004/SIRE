# ADR-017: Transferencias entre sucursales con tránsito en el kardex

**Estado:** aceptada (Oleada 2). **Supuestos abiertos:** S-5 a S-12 en `docs/decisiones-pendientes.md`.

## Contexto
CLAUDE.md §3: el stock se mueve solo por transferencias registradas; el saldo es la suma de movimientos; lo enviado y no recibido queda en EN_TRÁNSITO de la sucursal destino y no admite ventas.

## Decisión
- Estados: `REQUESTED → SENT → RECEIVED | PARTIALLY_RECEIVED`; `CANCELLED` solo desde `REQUESTED`. Una restricción CHECK liga el estado con las columnas de fecha y usuario, y las tablas no admiten DELETE ni TRUNCATE.
- **Enviar** = dos movimientos por línea: `TRANSFER_OUT` en la zona del origen y `TRANSIT_IN` en la ubicación «en tránsito» del destino, con el mismo costo (el promedio del origen en ese instante, que se congela en la línea).
- **Recibir** = por línea con cantidad recibida > 0, `TRANSIT_OUT` y `TRANSFER_IN` en la zona del destino (elegida de la lista o «Ubicación nueva…»). El `TRANSFER_IN` pasa por `recordMovement`, así que el promedio del destino lo recalcula `weightedAverageCost`, la misma función que las compras.
- **Diferencia** = enviado − recibido, que queda en tránsito. Cada línea guarda su motivo y el estado pasa a `PARTIALLY_RECEIVED`. Nada se pierde en silencio. Se resuelve desde la OLEADA 3 (ver «Resolución de la diferencia»).
- `stockOf` suma solo ubicaciones de tipo ZONE: el tránsito no se vende ni cuenta en ninguna sucursal. El código «en tránsito» es único por sucursal (índice parcial) y una restricción lo liga al tipo.
- **Concurrencia:** el encabezado se bloquea con `FOR UPDATE`; los productos, con `StockService.lockProducts` (orden por id de producto) antes del primer movimiento. Dos transferencias sobre la última unidad: una falla con 409 `INSUFFICIENT_STOCK` y la otra se completa.
- **Permisos:** `transferencia.solicitar|enviar|recibir|cancelar|ver`; los de acción se comprueban en la sucursal que actúa (origen para enviar, destino para solicitar y recibir). Los costos solo salen con `producto.ver_costo` (`SensitiveFields`).

## Consecuencias
Una transferencia mueve 2 a 4 movimientos por línea; el kardex muestra el recorrido completo. Los saldos no se editan nunca.

## Resolución de la diferencia (OLEADA 3)
- Tabla `transfer_difference` (inmutable, con trigger que rechaza resolver más de lo pendiente: enviado − recibido − reposiciones − bajas). Permiso nuevo `transferencia.resolver` (destino).
- **Reponer al origen** (además `transferencia.resolver` en el origen): `TRANSIT_OUT` en el destino y `TRANSFER_IN` en la zona del origen, al costo del envío; el promedio del origen se recalcula.
- **Dar de baja** (además `stock.ajustar` en el destino): `ADJUSTMENT` negativo en la ubicación en tránsito, al costo del envío; la pérdida valorada queda en `transfer_difference.loss_value` y no sale en la auditoría ni sin `producto.ver_costo`.
- **Reclamar**: no mueve stock; deja una nota y la diferencia sigue pendiente.
- El saldo en tránsito sigue siendo la suma de movimientos. El estado queda `PARTIALLY_RECEIVED`; la pantalla muestra «Diferencia resuelta» cuando no queda pendiente.
