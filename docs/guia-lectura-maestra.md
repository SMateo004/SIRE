# Guía de lectura maestra (para un revisor humano)

Rama `mvp/completo`, 2026-12-07. Ordenada por **riesgo**: lo que, si está mal, pierde dinero, stock o acceso. Diez bloques de 45 minutos más uno opcional. Con los bloques 1 a 6 cubre lo que toca el dinero y el inventario; con el 7 a 9, quién puede hacer qué. No hace falta leerlo todo: al final dice qué se puede dejar.

**Cómo leer cada bloque.** Primero el archivo de dominio (reglas), después una prueba que lo ejercite, después los commits. Los tiempos son para leer, no para ejecutar nada. Los commits se ven con `git show <hash> --stat` y luego el archivo; el historial completo de una ruta, con `git log --oneline -- <ruta>`.

**Qué ya hay de contexto.** `CLAUDE.md` §3 (reglas inviolables), `docs/decisiones-pendientes.md` (S-1 a S-26) y `docs/cierre-plan.md` (qué consta y qué no). Las guías por oleada (`docs/guia-lectura-oleada-4.md`, `-5.md`, `-5b.md`) cubren operación, calidad y mutación, no esta lista.

## Dinero

### Bloque 1 (45 min): cómo se calcula y se cobra una venta

| Leer | Qué mirar |
|---|---|
| `apps/api/src/modules/sales/internal/domain/margin.ts` (82 líneas) | La fórmula única: `(precio × (1 − cargas) − costo) / precio` (lectura A) y su despeje para el precio. Es lo que el contador debe validar |
| `apps/api/src/modules/sales/internal/domain/sale.ts` (268) | Redondeos, cargas por línea, congelado de costo y tasas, pago menor que el total |
| `apps/api/src/modules/sales/internal/sales.service.ts` (353) | Orden de pasos de `create`, interruptor de la venta bajo margen, quién queda como vendedor (`workstationId: null`: el PIN no existe) |
| `apps/api/src/modules/catalog/internal/rates.ts` y `margin-policy.ts` (100) | De dónde salen las tasas y el margen mínimo (producto > categoría > global) |
| Prueba: `sales/sales.service.test.ts`, `sales/domain.test.ts`, `sales/price-for-margin.test.ts` | Los casos numéricos (156,25 Bs) |

Commits: `3293c34` (reglas configurables: S-1 a S-4), `7107212` (cambio de precio con margen por sucursal), `2d35ce7` (diferencia de caja solo en la API), `42548ad` (idempotencia), `b802f51` y `4790957` (tests que mató la mutación). Pregunta a hacerse: ¿hay algún camino que cobre sin pasar por `margin.ts`?

### Bloque 2 (45 min): anulaciones, devoluciones, cotizaciones y caja

| Leer | Qué mirar |
|---|---|
| `sales/internal/domain/void-return.ts` (134) | Una venta nunca se borra; reembolso redondeado a 4 decimales; doble anulación |
| `sales/internal/postgres/postgres-ports.ts` (617) | Solo las consultas de anular y devolver; que usen la ubicación y el costo congelados |
| `sales/internal/cash-close.service.ts` (183) y `daily-report.service.ts` (218) | Cierre inmutable; «costo de lo vendido» con devoluciones de días posteriores (la pregunta abierta del reporte del día) |
| `sales/internal/quotes.service.ts` (144) y `domain/quote.ts` | La cotización no reserva stock; conversión una sola vez; precio cotizado |
| `packages/db/migrations/0015_sales.sql` (287) y `0020_cash_close.sql` (57) | Restricciones y triggers que impiden editar ventas y cierres |
| Prueba: `sales/full-flow.int.test.ts`, `sales/cash-close.int.test.ts` | El recorrido completo y el saldo final = suma del kardex |

Commits: `b40cff7` (cierre de caja e inmutabilidad), `1f5d19b` (cerrojos en orden), `8df697a` (costo de lo vendido resta devueltas), `b1b6ca8` (pantalla de anular o devolver), `4b1360b` (cotización convertida). Riesgo conocido: S-2, S-3 y S-4 son supuestos sin respuesta del dueño.

### Bloque 3 (45 min): precio, margen y costo real

| Leer | Qué mirar |
|---|---|
| `packages/shared/src/costing.ts` (155) | Reparto de costos con el mayor resto, promedio ponderado, saldo negativo |
| `apps/api/src/modules/pricing/internal/pricing.service.ts` (157) | Estado `PRECIO_PENDIENTE` a `VENDIBLE`, historial inmutable |
| `apps/api/src/modules/catalog/internal/price-change.service.ts` (124) y `sales/internal/margin-preview.service.ts` (148) | El margen por sucursal; que la vista previa no revele costos a quien no puede verlos |
| `packages/db/migrations/0016_pricing.sql` y `0019_tax_rule.sql` (80) | Cargas versionadas: una vigencia nueva, nunca sobrescribir |
| Prueba: `purchases/costing.test.ts`, `pricing/pricing.int.test.ts` | Casos numéricos conocidos |

Commits: `f4c1445`, `d60a3a0` (mayor resto y mitad hacia arriba, ADR-004), `45e7cbe` (anular entrada recalcula el promedio), `06199cc` (el cambio de precio no filtra costos).

## Stock

### Bloque 4 (45 min): kardex y saldos

| Leer | Qué mirar |
|---|---|
| `apps/api/src/modules/inventory/internal/stock.service.ts` (1.346 líneas; no entera) | `recordMovement` (l. 202), `lockProducts` (l. 323, orden de cerrojos), `movementCost` (l. 723), `cancelMovement` (l. 651), `stockOf` (l. 706) |
| `inventory/internal/movement-rules.ts` | Signo por tipo de movimiento |
| `packages/db/migrations/0014_inventory_purchasing.sql` (244) | El trigger que escribe el saldo, que impide cambiar o borrar movimientos y que rechaza saldo negativo |
| `packages/db/migrations/0029_stock_relocation.sql` y `0032_stock_list_indexes.sql` | Reubicación y los índices de la lista de stock |
| Prueba: `packages/db/src/inventory.int.test.ts` | El saldo lo escribe solo el trigger; la app no puede escribir saldos |

Commits: `0e6155b` (reubicación), `1f5d19b` y `ddf7023` (cerrojos H1 y H3), `a8a431d` (lista de stock). Pregunta: ¿alguna ruta modifica `stock_balance` sin pasar por el servicio?

### Bloque 5 (45 min): transferencias y diferencias

| Leer | Qué mirar |
|---|---|
| `apps/api/src/modules/transfers/internal/transfer.service.ts` (919) | Máquina de estados, cerrojos, costo congelado al enviar, diferencia pendiente, `resolveDifference` |
| `stock.service.ts`: `recordTransit` (l. 383) y `recordTransitLoss` (l. 429) | La ubicación EN_TRÁNSITO no cuenta en ninguna sucursal |
| `packages/db/migrations/0030_transfers.sql` (124) y `0031_transfer_differences.sql` (87) | CHECK, triggers y el guard de diferencias |
| Prueba: `transfers/transfers.int.test.ts`, `transfers/transfer-differences.int.test.ts` | Dos envíos del último ítem; lo que hay en tránsito es lo enviado y no recibido |
| `docs/adr/017-transferencias.md` | Decisiones y S-5 a S-15 |

Commits: `b33f202` (0030 y módulo), `466ee71` (resolver diferencias, 0031), `0be99fe` (promedio sin tránsito). Riesgo: 33 de 149 mutantes sin repetir contra todas las pruebas (`oleada-5b.md`).

### Bloque 6 (45 min): compras, doble envío y carreras

| Leer | Qué mirar |
|---|---|
| `apps/api/src/modules/purchases/internal/purchase.service.ts` (210) | Costos adicionales, ubicación obligatoria, permisos `compra.recepcionar` / `compra.registrar_costo` |
| `apps/api/src/infra/idempotency/idempotency.ts` (176) | Que la segunda petición simultánea reciba la misma respuesta y no repita el efecto |
| `apps/api/src/modules/sales/cross-race.int.test.ts` y `testing/double-submit.int.test.ts` | Los 15 pares y las operaciones con doble envío |
| `purchases/inventory-purchases.int.test.ts` | Anular una entrada; ajustes; costos visibles solo con permiso |

Commits: `42548ad` (idempotencia), `f1b246a` (carreras cruzadas), `2291e08` (reglas comunes de costo, ubicación y motivo), `a51a044`, `81d84a3`.

## Permisos

### Bloque 7 (45 min): RBAC, guard y campos sensibles

| Leer | Qué mirar |
|---|---|
| `apps/api/src/modules/access/internal/permission.guard.ts` (49), `permission.service.ts` (97), `permission-scope.ts` | Deniega por defecto; permiso de organización vs. de sucursal; 404 y no 403 entre sucursales |
| `access/internal/route-access-check.ts` y `apps/api/src/infra/http/route-access.ts` | La API no arranca con una ruta sin declarar |
| `access/internal/sensitive-fields.interceptor.ts` (66) | Quita costos y márgenes sin permiso, también como nulo |
| `packages/shared/src/permissions.ts` (147) | El catálogo de claves; `venta.bajo_margen`, `transferencia.resolver` |
| `packages/db/migrations/0003_rbac_workstation.sql` (260), `0012_role_provisional_defaults.sql`, `0017_provisional_companion_roles.sql` | Roles por defecto (Vendedor, Almacenista) y tablas `workstation` / `user_pin` |
| Prueba: `access/idor.int.test.ts`, `access/sensitive-dynamic.int.test.ts`, `access/route-walk.int.test.ts` | Barrido de todas las rutas |

Commits: `4300a47` (guard global), `c8b2c7a` (404 sin permiso en la sucursal), `e20ab99` (`@Self` estricto), `e2d42df` (cabeceras y recorrido de rutas). **Hallazgo para la revisión: las estaciones y el PIN no están construidos**: `workstation` y `user_pin` son solo esquema (`sales.service.ts` fija `workstationId: null`). El criterio de la Fase 0 sobre el PIN está incumplido (ver `cierre-plan.md`).

## Usuarios

### Bloque 8 (45 min): login, sesiones, contraseña y 2FA

| Leer | Qué mirar |
|---|---|
| `apps/api/src/modules/auth/internal/auth.guard.ts` (83), `token.service.ts` (115) | Verificación del token, llaves, alcance (`full`, `password_change`) |
| `auth/internal/login.service.ts` (169), `credential-attempts.ts` (306), `auth-policy.ts` | Retraso progresivo sin bloqueo duro (ADR-023), IP conocidas |
| `auth/internal/session.service.ts` (255) | Refresh rotativo, reutilización, cierre de sesiones |
| `auth/internal/password.service.ts` (290) y `password-policy.ts` | Argon2id, contraseña temporal, política |
| `auth/internal/mfa.service.ts` (456; ojear) | TOTP, códigos de recuperación, paso reciente, enrolamiento atado a la sesión |
| `packages/db/migrations/0005` a `0011` (todas cortas) | Columnas de sesión y MFA |
| Prueba: `auth/auth.int.test.ts`, `mfa.int.test.ts`, `password.int.test.ts` | |

Commits: `4ce5796` (PR #12, login y sesiones), `7b382b5` (enrolar exige paso reciente), `52e31aa`, `0e68023`, `e1e5189`, `95d3cef`. `docs/seguridad/modelo-amenazas.md` y los ADR 005, 019, 020, 023, 025 y 031 dan el porqué. Riesgo abierto: el defecto D-57P01 del CI (`docs/defectos-conocidos.md`).

### Bloque 9 (45 min): administración de usuarios, roles y auditoría

| Leer | Qué mirar |
|---|---|
| `apps/api/src/modules/auth/internal/users-admin.service.ts` (696; el centro) | `keepOneAdmin` y el cerrojo del último administrador, ADMIN bloqueado, motivo de 3 letras en cada rol dado o quitado, `bumpPermVersion` |
| `auth/internal/users-admin.controller.ts` | Que solo ADMIN pase la puerta |
| `apps/api/src/infra/audit/redact.ts` (22), `audit-reader.ts` (126), `audit.service.ts` (49), `allowlists.ts` | Lo único que evita fugas de costos y secretos en la auditoría |
| `apps/web/src/session/step-up.tsx` (130) | Reintento de la acción tras el TOTP |
| Prueba: `auth/users-admin.int.test.ts`, `auth/users-roles-security.int.test.ts`, `audit-view/audit-view.int.test.ts` | Sin autoconcesión; sin hashes ni contraseña temporal fuera de su respuesta |

Commits: `20edc30` (API de usuarios y roles), `b5ddd7e` (motivo y revisión de seguridad), `ad21f8e` (auditoría visible), `078588e`. Preguntas del dueño sobre esto: S-16, S-18, S-21, S-25, S-26.

## Migraciones

### Bloque 10 (45 min): `packages/db/migrations`

33 archivos (0000 a 0032), unas 2.100 líneas. No se lee fila por fila: se lee dónde está la lógica que el código da por sentada.

| Leer | Por qué |
|---|---|
| `0002_guards.sql` (34) y `0003_rbac_workstation.sql` | Triggers de base que no se pueden saltar desde la API |
| `0013_catalog.sql` (292) | Catálogo: funciones y triggers de normalización de códigos y de búsqueda, y las restricciones de unicidad (11 funciones o triggers) |
| `0014`, `0015`, `0020`, `0030`, `0031` (ya leídos en los bloques 2, 4 y 5) | Inmutabilidad y CHECK de dinero y stock |
| `0027_catalog_names_icu.sql` y `0032_stock_list_indexes.sql` | Collation ICU y los índices de rendimiento; confirmar que migran con la base en collation `C` |
| `packages/db/src/schema.int.test.ts` y `scripts/migraciones-versiones.mjs` | La prueba que compara 16 y 17 y desde cero o desde 27 |

Commits: `8dad661`, `0e6155b`, `58fbb48` (collation ICU), `1fee542` (renumeración), `a8a431d`. Pregunta: ¿alguna migración cambia datos existentes sin reversa? La 0028 rellena `created_by` a mano; revisar ese relleno.

### Bloque 11 (opcional, 30 min): pantallas de dinero

`apps/web/src/screens/sale/SaleScreen.tsx` (200), `reversal/ReversalScreen.tsx` (395), `cash/CashScreen.tsx` (409) y `counter/rules.ts`. La web no recalcula el margen; comprobar que solo muestra lo que devuelve la API (`3cf6107`).

## Qué NO hace falta leer

- **Pruebas:** salvo las nombradas arriba; las de importación, archivos hostiles y rendimiento (`catalog-import/*.test.ts`, `zip-bomb-*.test.ts`, `import-performance.int.test.ts`) son infraestructura de calidad, no reglas de negocio.
- **Importador** (`apps/api/src/modules/catalog-import`) y su pantalla: es riesgo de datos, no de dinero ni de acceso; lo cubren `docs/diseno-importador.md` y las pruebas.
- **Pantallas web** que no sean dinero (usuarios, roles, auditoría, atributos, transferencias, productos): son presentación; las reglas están en la API.
- **Diseño visual y accesibilidad:** `apps/web/src/design/`, `docs/web/`, `docs/informes/ux-*`, `ui-*`.
- **Operación:** `scripts/` (respaldos, tareas programadas, `mutar.mjs`), `render.yaml`, `infra/`, `docs/despliegue.md`, `docs/monitoreo.md`: ya revisadas en las guías de las oleadas 4 y 5.
- **Informes históricos** en `docs/informes/` (salvo `oleada-5.md`, `oleada-5b.md` y `correcciones-flujos-admin.md`) y `ESTADO.md`, que en este árbol está desactualizado (de 2026-10-26).
- **Commits de estilo** (`98ff4b7`, solo formato) y los de documentos.
