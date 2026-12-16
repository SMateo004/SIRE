# Informe de la Oleada 3

Rama `mvp/completo`, sin push. Alcance: pasos 0 a 4 del encargo. Fecha: 2026-12-05.

## Qué se hizo

| Paso | Resultado |
|---|---|
| 0 | Se restauró la fuerza del test de «en tránsito» (`products.int.test.ts`: escribir «en tránsito» como zona termina en una ZONE llamada `EN TRÁNSITO`, nunca en la ubicación virtual). Los otros 3 tests adaptados solo cambiaron conteos exactos y no perdieron fuerza. |
| 1 | Diferencias de transferencia: reponer al origen, dar de baja y reclamar. Migración 0031, permiso `transferencia.resolver`, kardex, auditoría, pantalla. 15 tests de integración y 4 web; mutaciones M1-M11 y W1-W4 matadas. |
| 2 | Usuarios y roles solo ADMIN: alta con contraseña temporal una sola vez, desactivar/reactivar, roles por sucursal, reset de contraseña y 2FA, matriz de permisos editable con ADMIN bloqueado. 19 int + 9 web; mutaciones U1-U15 y V1-V8 matadas. |
| 3 | Auditoría visible: `GET /auditoria` con filtros y cursor, sin costos, márgenes ni secretos; pantalla. 8 int (incluye test de fuga) + 7 web; mutaciones A1-A10 y X1-X6 matadas. |
| 4 | Atributos: **no existían en la UI ni en la API**; se construyeron (CRUD con reglas de uso). 9 int + 8 web; mutaciones B1-B10 y Y1-Y7 matadas. Compatibilidad de vehículos: **ya está en la rama** (tablas, importador, búsqueda por vehículo); `feat/render-sin-docker` ya es ancestro, no hizo falta integrar nada. |

Decisiones y supuestos: `docs/decisiones-pendientes.md` S-13 a S-22. ADR nuevos 032, 033, 034 y la sección «Resolución de la diferencia» en ADR-017.

## Regresión serial (corrida sobre el código final salvo lo indicado)

- `pnpm typecheck`: OK. `pnpm lint` y `check:lint-ignores`: OK (tras corregir 4 errores que la primera pasada encontró: lectura de `audit_event` fuera de `infra/audit`, límites de módulos, una variable sin uso).
- `pnpm test`: API 57 archivos / 493 tests; web 50 / 546; db 6. Todo verde.
- `pnpm test:int`: verde en la corrida completa. Después hubo un refactor (mover la lectura de auditoría a `infra/audit`); sobre él se volvieron a correr solo los int de auditoría y usuarios (27 verdes) y las unitarias de la API, no la suite de integración completa.

## NO verificado

1. **E2E (Playwright) y `demo:ensayo` no se corrieron** en toda la oleada: hay 30 procesos de Chrome del usuario abiertos y la regla es no correrlos así. Están escritos y pasan typecheck y lint, pero **nunca se ejecutaron**: `e2e/transfers.spec.ts` (paso de resolución), `e2e/users.spec.ts`, `e2e/audit.spec.ts`, `e2e/attributes.spec.ts` y los pasos 11 a 14 del ensayo. El paso 0 («repetir E2E y demo:ensayo sobre el código final de la Oleada 2») por eso tampoco se completó.
2. Los selectores de esos E2E se escribieron leyendo las pantallas, sin verlas renderizadas; es el sitio donde más probable es un fallo.
3. `users.spec.ts` asume que tras `setUpAdmin` el paso reciente puede o no estar vigente y lo maneja si aparece el diálogo; no se probó.
4. axe (accesibilidad) solo se evalúa dentro de los E2E, es decir, tampoco corrió sobre las pantallas nuevas.
5. La pantalla de producto aún no dibuja campos para los atributos definidos (la API los valida y guarda).
6. Crear y renombrar roles quedó en backlog.

## Guía de lectura por riesgo

**Alto (dinero, stock, acceso):**
1. `packages/db/migrations/0031_transfer_differences.sql` y `transfer.service.ts` (`resolveDifference`): el saldo en tránsito debe seguir siendo la suma de movimientos; mirar el trigger `transfer_difference_guard` y `recordTransitLoss` en `stock.service.ts`.
2. `users-admin.service.ts`: invariantes del último ADMIN y de uno mismo (`keepOneAdmin`, cerrojo `adminLockKey`), bloqueo del rol ADMIN, `bumpPermVersion`.
3. `audit-reader.ts` y `redact.ts` (en `infra/audit`): lo único que impide fugas de costos y secretos en la lectura.

**Medio:**
4. `attributes.service.ts`: reglas OPTION_IN_USE, CATEGORY_IN_USE y ATTRIBUTE_IN_USE (consultas SQL a mano sobre `product.attributes`).
5. `session/step-up.tsx`: reintento de la acción tras el TOTP.
6. `allowlists.ts`: entradas nuevas de `transfer` y `attribute_definition`.

**Bajo:** pantallas (`screens/users`, `audit`, `attributes`), copy, rutas, iconos, ADR y docs.

## Commits (WIP por bloque)

d02a266 · 466ee71 · 49c9003 · 20edc30 · 0587f19 · ad21f8e · 1e2e44c · 2a50542 · b9640f5 · a92fa45 · 078588e
