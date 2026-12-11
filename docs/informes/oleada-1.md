# Oleada 1: informe

## Hecho
- `POST /productos` rechaza con 422 `BELOW_MIN_MARGIN` un precio bajo el mínimo (misma función que el alta guiada, la pantalla y la venta).
- La diferencia de caja se calcula solo en la API (`POST /caja/diferencia`); la web la muestra.
- `/caja/diferencia` exige `caja.cerrar` en la sucursal, igual que el cierre. Test: `cash-close.int.test.ts` («la vista previa…») comprueba 403 para un vendedor y para quien solo ve reportes, y que no deja cierres ni auditoría.
- Cuatro reglas en `organization_setting` (`/configuracion/reglas`, pantalla «Reglas del negocio», auditadas): ver `docs/decisiones-pendientes.md`.
- Ubicación de devolución: el default sigue siendo el anterior (`INDICATED`; la pantalla manda la ubicación de la línea vendida, `ReversalScreen.tsx:235`). La otra opción es `PRODUCT_ZONE`.
- H2 nace en el valor más estricto, por instrucción; es el único default que cambia comportamiento.

## Informe (sin cambiar código)
- **Aviso de margen por línea en compras:** no existe. `purchase.service.ts` y `PurchaseScreen.tsx` no juzgan el margen; un costo nuevo puede dejar el precio vigente bajo el mínimo sin avisar. Se resolvería con `PriceChangeService.assess` (ya juzga por sucursal) sobre el costo promedio resultante, solo para quien tiene `margen.ver`.
- **Auditoría de usuarios y roles:** el registro de acciones (`audit-actions.ts`) declara `user.updated`, `user.deactivated`, `user.reactivated`, `role.created`, `role.updated`, `role.permissions_changed`, `role.assigned`, `role.unassigned`, pero no hay controladores HTTP de usuarios ni roles (E-28 pendiente). Solo los comandos de consola emiten `user.created`, `user.admin_created`, `user.bootstrap_admin` y `role.assigned`. La configuración y los ajustes sí se auditan (`setting.changed`, `tax_rule.*`, `margin_policy.changed`).

## No verificado
- **E2E (Playwright) y `demo:ensayo` no se corrieron** en esta pasada.
- Las pruebas web fallan a veces con «Failed to start forks worker» cuando la PC está cargada; pasan al repetirlas solas.
- El test de «falla antes» de la caja y de las reglas se hizo por construcción (rutas y códigos nuevos), no con mutación.

## Regresión local en serie (2026-12-04)
- `pnpm typecheck`: sin errores. `pnpm lint`: sin salida de errores.
- Unitarios API: 490 de 491 pasaban; el que fallaba era `route-table.test.ts` (faltaban las 3 rutas nuevas). Corregido y vuelto a correr solo: pasa. No repetí la suite entera.
- Unitarios web: 44 archivos, 476 pruebas, pasan.
- Integración API: 46 archivos pasan y 2 se saltan; 398 pruebas pasan y 2 se saltan.
