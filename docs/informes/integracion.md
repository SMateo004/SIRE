# Informe: integración de la anulación y paginación de GET /stock

Rama `feat/inventario-integracion` en `C:\w2`, creada desde `1bc1f8c` (`feat/inventario-ventas`). Fecha: 2026-11-20. Sin push.

## Guía de lectura por riesgo

Leer en este orden. Primero lo que puede romper a otros o cambiar dinero, al final lo que solo se verificó.

### 1. Riesgo alto: cambio de contrato en `GET /stock` sin producto (IC-18)

- **Qué cambia:** antes devolvía hasta 500 filas en un arreglo. Ahora devuelve una página de 100 filas por defecto (de 1 a 200 con `limit`) y un campo nuevo `nextCursor`.
- **Quién se rompe:** un cliente que lea solo la primera respuesta ve a lo sumo 100 filas, sin error. Hoy `apps/web/src` no llama a `/stock` (búsqueda en el árbol), así que el riesgo es para lo que se escriba después y para scripts externos.
- **Con producto no cambia:** devuelve todas sus sucursales y `nextCursor: null`. `productId` junto con `cursor` o `limit` es 422 `VALIDATION_ERROR`.
- **Orden total:** nombre del producto, id del producto, nombre de la sucursal, id de la sucursal. El corte de página es por comparación de filas en SQL (keyset), no por `OFFSET`.
  - Dos productos con el mismo nombre no se pierden ni se repiten (test con dos "PAG Bomba").
  - Si se renombra un producto entre dos páginas, puede aparecer dos veces o ninguna. Es lo esperado en un keyset y no se cubre.
- **Cursor:** es opaco, base64url de la última fila. Si no se puede leer, responde 422 `INVALID_CURSOR`, nunca 500. No va firmado: un cliente puede fabricar uno, pero solo cambia desde dónde lee, y el filtro de organización y sucursales se aplica igual.
- **Dónde leer:**
  - `apps/api/src/modules/inventory/internal/stock.service.ts` (`listStock`)
  - `internal/stock.controller.ts`
  - `internal/stock-cursor.ts`
  - `internal/schemas.ts`
  - `docs/decisiones-piloto.md` (fila IC-18)
- **Es un supuesto:** IC-18 es una decisión mía, no del dueño. Queda en `decisiones-piloto.md` para confirmarla.

### 2. Riesgo alto: dinero, la anulación de una entrada recalcula el promedio (IC-11)

- **Qué hace:** anular una entrada la retira a su costo original con `(S×A − q×c)/(S−q)`, redondeado a 4 decimales mitad hacia arriba (C-4, C-6).
  - Si el resultado sería negativo, la anulación se rechaza con `COST_REVERSAL_IMPOSSIBLE` y no se escribe nada.
  - Con saldo 0, el promedio no cambia.
  - No se puede anular dos veces ni anular una anulación.
- **Ajuste pedido:** el test que traía la rama de compras esperaba mitad al par. Ahora es "(3 × 1,0003 − 1 × 1) / 2 = 1,00045 → 1,0005". El código ya usaba `ROUND_HALF_UP`; solo cambiaron el test y el texto de IC-11.
- **Dónde leer:**
  - `apps/api/src/modules/purchases/costing.ts` (`averageAfterReversal`)
  - `costing.test.ts`
  - `inventory/internal/stock.service.ts` (`reversesEntry`)
  - las pruebas de anulación en `inventory-purchases.int.test.ts`
- **Es un supuesto:** IC-11 tampoco está confirmado por el dueño ni por el contador.

### 3. Riesgo medio: infraestructura de pruebas

- **Tiempo de arranque de la base de prueba:** `packages/db/src/testing/postgres.ts` lo lee de `SISREP_TEST_DB_STARTUP_MS`, con 120 s por defecto. En `1bc1f8c` estaba fijo en 540 s.
  - En esta máquina corrí con `SISREP_TEST_DB_STARTUP_MS=540000`.
  - En CI rige el valor por defecto de 120 s, que no verifiqué allí.

### 4. Riesgo bajo: solo verificación

La regresión y las mutaciones de abajo. `auth.int.test.ts`, que el informe de compras registró como intermitente, pasó en esta corrida. Eso no prueba que el problema esté resuelto.

## Commits sobre `1bc1f8c`

| Hash | Qué |
|---|---|
| `c8f6294` | cherry-pick: anular una entrada recalcula el promedio |
| `4d7154c` | cherry-pick: arranque configurable de la base de prueba; IC-11 (conflicto resuelto a favor de la variable de entorno) |
| `13daa8c`, `089aa33` | cherry-pick: informe de compras y su verificación |
| `e5b6c72` | test a mitad hacia arriba (1,00045 → 1,0005) y mutaciones AN-01 a AN-10 versionadas |
| `9d768a0` | tests de la paginación antes del código: cursor (unitario) e integración |
| `0bd90d8` | paginación de `GET /stock` sin producto (IC-18) |

## Regresión completa, en serie (12:23–12:48)

| Paso | Resultado |
|---|---|
| typecheck (api, web) | sin errores |
| lint | sin errores |
| prettier | sin diferencias |
| unitarios de la API | 39 archivos, 383 tests en verde |
| unitarios de los demás paquetes | 24 archivos, 211 tests en verde |
| integración de `packages/db` | 8 archivos, 76 tests en verde |
| integración de la API | 28 archivos, 258 tests en verde; 1 omitido |

El test omitido es la medición de rendimiento, que solo corre con `SISREP_PERF=1`.

## Corrida completa de mutaciones (12:48–15:10)

**Resultado:** 93 de 96 muertas, todas según lo esperado. El script terminó con código de salida 0.

| Grupo | Muertas | Esperado de otra forma |
|---|---|---|
| A: costeo, kardex y compras (A-M01…A-M21, A-M03b) | 21 de 22 | A-M12 sobrevive por diseño |
| AN: anulación (AN-01…AN-10) | 10 de 10 | — |
| P: paginación (P-01…P-05) | 5 de 5 | — |
| I, F, P-M: importador y precio aprobado | 6 de 6 | — |
| R: roles de organización (R-M1…R-M6) | 6 de 6 | — |
| D: migraciones de la base (D-M1…D-M5) | 5 de 5 | — |
| C: catálogo (C-M01…C-M21) | 20 de 21 | C-M20 sobrevive por diseño |
| B: ventas (B-M1…B-M21) | 20 de 21 | B-M12 retirada (regla quitada el 2026-11-17) |

### Las que no mueren

- **A-M12** (sin comprobar el saldo antes de la salida): el CHECK de saldo no negativo de la base atrapa la salida y su error se traduce a `INSUFFICIENT_STOCK`. A-M14, que quita también esa traducción, sí muere.
- **C-M20** (margen de categoría sin el chequeo de `precio.editar` del servicio): la ruta ya exige el permiso. Es defensa en profundidad y no cambia nada visible por HTTP.

### Mutaciones de la paginación

| ID | Mutación | Test que la mata |
|---|---|---|
| P-01 | orden sin desempate por id | orden total, de a 3 |
| P-02 | sin la fila de más (nunca hay página siguiente) | orden total, de a 3 |
| P-03 | el cursor no se aplica | orden total, de a 3 |
| P-04 | cursor ilegible tratado como primera página | 422 |
| P-05 | acepta `cursor` o `limit` con `productId` | 422 |

## Qué no se verificó

- Sin push y sin CI: todo corrió en esta máquina (Windows, Docker Desktop, base de prueba con 540 s de arranque).
- La medición de rendimiento de `GET /stock` (`SISREP_PERF=1`) no se corrió con la paginación. Sus etiquetas dicen ahora "primera página, 100 filas", pero no hay número nuevo.
- IC-11 e IC-18 siguen siendo supuestos pendientes de confirmación.
