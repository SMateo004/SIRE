# Oleada 2: transferencias entre sucursales

## Hecho
- Estados SOLICITADA → ENVIADA → RECIBIDA | RECIBIDA_PARCIAL; CANCELADA con motivo, solo antes de enviar. Auditada en cada paso (`transfer.requested|sent|received|cancelled`), sin costos.
- Kardex: al enviar sale del origen (`TRANSFER_OUT`) y entra a «en tránsito» del destino; al recibir sale del tránsito y entra a la zona del destino (`TRANSFER_IN`). El tránsito no se vende ni cuenta en ninguna sucursal.
- Diferencia (recibido < enviado): queda en tránsito como pendiente, con motivo obligatorio. Nunca se pierde en silencio.
- Costo: el destino entra con el promedio del origen al enviar (congelado en la línea) y recalcula su promedio con la misma función que las compras. Ver S-5 en `docs/decisiones-pendientes.md`.
- Ubicación de destino: de la lista de la sucursal o «Ubicación nueva…».
- Permisos: `transferencia.solicitar|enviar|recibir|cancelar|ver` (migración 0030, seed). La API rechaza lo que la pantalla bloquea.
- Concurrencia: cerrojos en orden por `StockService.lockProducts`; dos transferencias del último ítem → una falla con 409 limpio.
- Pantalla `/transferencias`: lista con estados y filtros, solicitar, enviar, recibir, cancelar; costos solo con `producto.ver_costo`.
- ADR-017 y supuestos S-5 a S-12.

## Pruebas
- 20 de integración de transferencias, 11+ web, E2E `transfers.spec.ts`, paso 10 de `demo:ensayo`.
- **Mutaciones (10 + 1 corregida):** 10 de 11 murieron con la suite existente (estados de enviar/recibir/cancelar, enviar de más, recibir de más, motivo de diferencia, costo de entrada, permiso de envío, salida del tránsito). Sobrevivió una: `stockOf` contando el tránsito. Se mató con un test nuevo (promedio del destino con mercadería aún en tránsito: 15, no 16). Una mutación sobre `zoneExists` también sobrevivió: es equivalente, porque el CHECK `location_transit_code` y el índice único cubren el choque de nombres.
- Cuatro tests viejos se ajustaron por el cambio (catálogo de permisos 52, tablas, acciones de auditoría 58, barrido de costos con una transferencia sembrada, y un test de productos que creaba un «EN TRANSITO» que el CHECK nuevo ya no admite).

## Regresión en serie (2026-12-05)
typecheck y lint limpios; unitarios API 492, web 493; db 76; integración API 418 (2 saltadas). E2E: 20 pasan, 2 saltadas (`single-origin`, ya lo estaban); `demo:ensayo` en `sisrep_demo_mvp`, 16 pasos ok.

## No verificado
- E2E y `demo:ensayo` corrieron **antes** de un último refactor del cálculo de `can{send,receive,cancel}` en la lista y de los ajustes de tests; esas partes las cubren los tests de integración, pero no repetí el E2E.
- E2E con Chrome del usuario abierto (usa Edge; memoria libre ~3,9 GB).
- No hay pantalla para **resolver** una diferencia pendiente (reponer, dar de baja, reclamar): backlog, pregunta 10 de `docs/demo-dueno.md`.
- Sin envío parcial con segundo envío, sin aprobación y sin cancelar tras enviar (S-6, S-9, S-10).
- Rendimiento de la lista con miles de transferencias: no medido.
- `packages/shared` no tiene suite de pruebas propia.

## Guía de lectura (por riesgo)
1. `apps/api/src/modules/transfers/internal/transfer.service.ts`: máquina de estados, cerrojos, diferencia.
2. `apps/api/src/modules/inventory/internal/stock.service.ts`: `recordTransit`, `movementCost`, `stockOf`.
3. `packages/db/migrations/0030_transfers.sql`: CHECKs, triggers, permiso.
4. `apps/api/src/modules/transfers/transfers.int.test.ts`.
5. `apps/web/src/screens/transfer/TransfersScreen.tsx` y `transfer-rules.ts`.
6. `docs/adr/017-transferencias.md` y `docs/decisiones-pendientes.md` (S-5 a S-12).
