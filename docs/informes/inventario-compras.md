# Informe: HITO "Inventario y compras"

Rama local `feat/inventario-compras`, desde `main` en 61ba5de. **Sin push ni PR:** el CI de GitHub está caído por la facturación de la cuenta. Fecha: 2026-11-17.

## 1. Qué se construyó

**Base de datos (migración 0014, `packages/db/migrations/0014_inventory_purchasing.sql`):**

| Tabla (conceptual) | Física | Qué garantiza la base |
|---|---|---|
| ubicación | `location` | Código de texto por sucursal (IC-7); única por sucursal y código |
| producto_sucursal | `product_branch` | Una sola ubicación por producto y sucursal (ADR-016), y de esa sucursal (FK compuesta) |
| movimiento_inventario | `stock_movement` | **Inmutable:** sin `UPDATE`, `DELETE` ni `TRUNCATE`, ni para la app ni para el dueño. Signo por tipo (`CHECK`); motivo obligatorio; una anulación por movimiento |
| stock_saldo | `stock_balance` | **Lo escribe solo un trigger** (`stock_movement_apply`, `SECURITY DEFINER`): la app no tiene privilegio para insertar ni cambiar saldos. `CHECK (quantity >= 0)`: una salida sin stock falla también si dos transacciones llegan a la vez |
| costo vigente | `product_cost` | Costo promedio por producto y sucursal. Su fila es el cerrojo de los movimientos del producto en la sucursal |
| historial de costo | `cost_history` | Una fila por cambio de promedio; inmutable; atada a su movimiento por (organización, movimiento, producto, sucursal) |
| compra, ítem, costo adicional | `purchase`, `purchase_item`, `purchase_extra_cost` | Ítems y costos inmutables; el ítem es de la sucursal de su compra y su movimiento es del mismo producto y sucursal |

Además, `branch` gana `unique (organization_id, id)` para las referencias compuestas. Es aditivo y no cambia ninguna migración que ya esté en `main`.

**Cálculo (`packages/shared/src/costing.ts`, con `decimal.js`, sin `number`):** reparto de costos adicionales, costo unitario real y costo promedio ponderado.

**API (`apps/api/src/modules/inventory` y `.../purchases`):**

| Endpoint | Permiso de la ruta | Además, en el handler |
|---|---|---|
| `POST /api/v1/compras` | `compra.crear` | `compra.registrar_costo` y `compra.confirmar` (organización), `compra.recepcionar` en la sucursal |
| `GET /api/v1/compras/:id` | `compra.crear` | Sin `compra.registrar_costo`, exige `compra.recepcionar` en la sucursal de la compra |
| `GET /api/v1/stock?productId&branchId` | `stock.ver` | Solo las sucursales donde tiene `stock.ver` |
| `POST /api/v1/stock/ajustes` | `stock.ajustar` | `stock.ajustar` en la sucursal del cuerpo; fijar un costo exige `compra.registrar_costo` |
| `GET /api/v1/productos/:id/kardex?branchId` | `stock.ver` | `stock.ver` en la sucursal |

- **Costos:** `averageCost`, `unitCost`, `allocatedExtra`, `realUnitCost` y `extraCosts` se quitan de **toda** respuesta sin `producto.ver_costo` (interceptor de ADR-006).
- **Auditoría:** `purchase.created` y `stock.adjusted`, en la misma transacción, sin costos (IC-15).

**El kardex (`StockService.recordMovement`) hace, en la transacción de quien lo llama:**

1. Bloquea la fila de costo del producto en la sucursal (`SELECT … FOR UPDATE`).
2. Resuelve la ubicación única.
3. Comprueba el saldo antes de una salida.
4. Inserta el movimiento (el trigger mueve el saldo).
5. En una entrada, recalcula el promedio y deja el historial.

Si algo escribe sin pasar por aquí, el `CHECK` del saldo es la segunda barrera; su error se traduce a `409 INSUFFICIENT_STOCK`.

**IMP-21 (aplicar el lote del importador a stock inicial): no se hizo.** No existe `import_batch` (IMP-02 sigue pendiente). Cuando exista, el lote llama a `recordMovement` con un tipo `INITIAL_STOCK` (se agrega al enum) y la ubicación de la fila.

## 2. Casos numéricos calculados a mano

Se escribieron antes que el código (`costing.test.ts`) y se vieron fallar (`allocateExtraCosts is not a function`, 10 de 10).

**Reparto, ítems A = 4 × 2,50; B = 2 × 10,00; C = 1 × 10,00 (valores 10 / 20 / 10):**

**Actualizado el 2026-11-17 (C-4 y C-5):** el reparto usa el método del mayor resto de ADR-004 y el redondeo es mitad hacia arriba. Los casos de esta sección son los vigentes; los anteriores daban 0,08 / 0,09 / 0,03.

| Costo adicional | Exacto | Truncado al centavo | Centavos que faltan, por mayor resto | Resultado |
|---|---|---|---|---|
| Flete 0,10 por valor | 0,025 / 0,05 / 0,025 | 0,02 / 0,05 / 0,02 = 0,09 | 1: restos 0,005 / 0 / 0,005, empate, gana A | 0,03 / 0,05 / 0,02 |
| Aduana 0,10 por unidad (4 / 2 / 1) | 0,0571 / 0,0286 / 0,0143 | 0,05 / 0,02 / 0,01 = 0,08 | 2: restos 0,0071 / 0,0086 / 0,0043, a B y a A | 0,06 / 0,03 / 0,01 |
| Total por ítem | | | | **0,09 / 0,08 / 0,03 = 0,20** |

- **Costo real:** A = (10 + 0,09) / 4 = **2,5225**; B = (20 + 0,08) / 2 = **10,0400**; C = (10 + 0,03) / 1 = **10,0300**.
- **Por unidad, restos iguales** (1 × 10 / 1 × 20 / 1 × 10, flete 0,10): 0,03 / 0,03 / 0,03 = 0,09, y el 0,01 va a la primera línea, aunque la segunda valga más: **0,04 / 0,03 / 0,03**.
- **Empate:** tres ítems de 10 Bs y 10,00 de flete: 3,33 × 3 = 9,99, y el 0,01 va al primero: **3,34 / 3,33 / 3,33**.

**Promedio ponderado, (saldo × promedio + cantidad × costo) / (saldo + cantidad), 4 decimales mitad hacia arriba:**

| Paso | Cuenta | Promedio |
|---|---|---|
| Compra 10 a 5,0000 (saldo 0) | arranca en el costo | 5,0000 |
| Compra 5 a 8,0000 | (10 × 5 + 5 × 8) / 15 = 90 / 15 | 6,0000 |
| Compra 3 a 7,3333 | (15 × 6 + 3 × 7,3333) / 18 = 111,9999 / 18 = 6,22221666… | **6,2222** |

**Compra tras salidas:**

- Compra 10 a 5, venta de 4 (saldo 6, promedio 5, la salida se valora a 5,0000) y compra 6 a 8: (6 × 5 + 6 × 8) / 12 = 78 / 12 = **6,5000**.
- Si se ponderara con las 10 compradas en vez del saldo, daría (10 × 5 + 6 × 8) / 16 = 6,125. Con saldo 0, el promedio arranca de nuevo: 2 a 9 da **9,0000**.

**Caso que separa la aritmética exacta de `number`:** saldo 1 a 1,0004 y entrada 1 a 3,3333 da exactamente 2,16685. Mitad hacia arriba da **2,1669** (desde C-5; antes, mitad al par, daba 2,1668). Con `number`, 2,16685 no es exacto y el redondeo puede caer en 2,1668.

## 2b. Promedio al anular una entrada (agregado el 2026-11-17)

**Regla [SUPUESTO IC-11]:** se retira la cantidad a su costo original, A' = (S × A − q × c) / (S − q), con 4 decimales mitad al par.

- **No se vuelve al promedio histórico:** si hubo movimientos en el medio, ese promedio ya no corresponde al inventario que queda. Esta regla es la que mantiene el valor del inventario igual a la suma del kardex.
- **Si el saldo queda en 0:** el promedio no cambia.
- **Si el resultado sería negativo:** la anulación se rechaza.

| Caso | Cuenta | Resultado |
|---|---|---|
| 10 a 5 y 10 a 8 (20 a 6,5); se anula la de 8 | (20 × 6,5 − 10 × 8) / 10 = 50 / 10 | **5,0000**, el de antes |
| Igual, pero con 5 vendidos en el medio (15 a 6,5) | (15 × 6,5 − 10 × 8) / 5 = 17,5 / 5 | **3,5000**, no 5 |
| Saldo 3 a 1,0003; se anula 1 a 1,0000 | (3,0009 − 1) / 2 = 1,00045 | **1,0004** (mitad al par; mitad hacia arriba daría 1,0005) |
| Saldo 10 a 5; se anula una entrada de 10 | queda saldo 0 | **5,0000**, no cambia |
| 10 a 12 y 10 a 2 (20 a 7), salen 10, entra 1 a 7 (11 a 7); se anula la de 12 | (77 − 120) / 1 = −43 | **Rechazada** (`COST_REVERSAL_IMPOSSIBLE`) |

Anular una **salida** la devuelve como entrada a su costo de salida, que era el promedio vigente. Si no hubo movimientos en el medio, el promedio no cambia.

Los tests unitarios de la regla se vieron fallar antes de implementarla (`averageAfterReversal is not a function`, 5 de 5). Los de integración no: Docker no levantaba contenedores en ese momento. Su capacidad de detectar errores la miden las mutaciones A06 a A10, y A06 restaura exactamente la regla anterior.

## 3. Tests

| Archivo | Tipo | Tests | Qué cubre |
|---|---|---|---|
| `apps/api/src/modules/purchases/costing.test.ts` | Unitario | 15 | Los casos de arriba, 1.000 compras al azar (la suma del reparto es igual al total, al centavo, y nunca es negativa) y 5 casos del promedio al anular una entrada (sección 2b) |
| `apps/api/src/modules/inventory/movement-rules.test.ts` | Unitario | 4 | Signo por tipo e inverso de la anulación |
| `packages/db/src/inventory.int.test.ts` | Integración (PostgreSQL) | 8 | Saldo = suma de movimientos; la app no puede escribir saldos ni cambiar movimientos; saldo negativo rechazado; **dos salidas del último ítem desde dos conexiones: una falla con 23514**; signo por tipo; anulación única; ubicación única y de la sucursal; historial atado a su movimiento; tablas de solo inserción |
| `apps/api/src/modules/purchases/inventory-purchases.int.test.ts` | Integración (API + PostgreSQL) | 17 | Ver abajo |
| `apps/api/src/modules/inventory/stock-performance.int.test.ts` | Medición (API + PostgreSQL) | 1 | `GET /stock` con 50.000 productos (sección 4b). Solo corre con `SISREP_PERF=1` |
| `packages/db/src/schema.int.test.ts`, `catalog-upgrade.int.test.ts` | Integración | ajustados | Lista de tablas con las 9 nuevas; la cuenta de migraciones aplicadas sale del journal |
| `apps/api/src/infra/audit/audit.test.ts`, `modules/access/route-table.test.ts` | Unitario | ajustados | Las 2 acciones y las 5 rutas nuevas, con su permiso |

**`inventory-purchases.int.test.ts`, por la API:**

1. Compra con flete por valor y aduana por unidad: `0.08 / 0.09 / 0.03` y costos reales `2.5200 / 10.0450 / 10.0300`; la suma de lo prorrateado en la base es `0.20`; queda `purchase.created`.
2. Tres compras: promedio `6.2222` y su historial `5 → 6 → 6.2222`.
3. Compra tras una salida: kardex con la salida a `5.0000` y promedio final `6.5000`.
4. **Dos salidas del último ítem a la vez, por el servicio:** una pasa y la otra recibe `INSUFFICIENT_STOCK`. Saldo y suma de movimientos quedan en 0.
5. **Dos entradas a la vez:** el promedio queda en `6.4286`, se ponderan una después de la otra.
6. Compra con un ítem en otra ubicación: `409 LOCATION_MISMATCH` y no queda nada escrito, tampoco el otro ítem.
7. Ajustes: sin permiso, 403; en otra sucursal, 404; sin ubicación, 422; sin costo, 422; con costo y sin `compra.registrar_costo`, 403; con promedio ya fijado y costo propio, `422 COST_NOT_ALLOWED`; salida mayor que el saldo, `409 INSUFFICIENT_STOCK`; auditoría con el motivo.
8. **Sin `producto.ver_costo` no viaja ningún costo,** en ninguna de las 5 respuestas (compra, stock con y sin sucursal, kardex y ajuste). Con el ADMIN, sí viajan.
9. Compras: sin `compra.crear`, sin `compra.registrar_costo` o sin `compra.confirmar`, 403; con los cuatro permisos, sin ser ADMIN, 201.
10. Stock en dos sucursales: el ADMIN ve las dos; un usuario de la central, solo la central.
11. **Anulación** (6 tests, por el servicio):
    - Anular una entrada sin movimientos en el medio vuelve a 5,0000.
    - Con una venta en el medio, retira a su costo y da 3,5000.
    - Anular una venta la devuelve a su costo, sin cambiar el promedio.
    - Con saldo restante 0, el promedio no cambia.
    - Si el promedio daría negativo, `409 COST_REVERSAL_IMPOSSIBLE` y no queda nada escrito.
    - Una anulación no se repite (`ALREADY_CANCELLED`), no se anula (`CANNOT_CANCEL_CANCELLATION`) ni deja el saldo negativo (`INSUFFICIENT_STOCK`); un movimiento de otra organización da 404.

## 4. Mutaciones

**Repetidas el 2026-11-18** con el script versionado `apps/api/scripts/mutations.mjs`, sobre la rama integrada `feat/inventario-ventas` y con las reglas nuevas de C-4 y C-5: resultados en `docs/informes/ventas.md` §0. M01, M03 y M07 cambiaron de sentido con esas reglas.

Cada mutación se aplicó sobre el código, se corrió el test indicado y se restauró el archivo (script en el scratchpad de la sesión). "Falla" quiere decir que algún test la detectó.

**Dinero (tests unitarios de `costing.test.ts`; se recompila `packages/shared` en cada una):**

| # | Mutación | Resultado | Test que la detecta |
|---|---|---|---|
| M01 | Reparto al centavo mitad hacia arriba | **Falla** (2 de 10) | Flete 0,10 por valor (B queda 0,04, no 0,06); flete y aduana juntos |
| M02 | Prorratear sin residuo | **Falla** (5 de 10) | Los tres casos con residuo y las 1.000 compras al azar (la suma no cuadra) |
| M03 | Residuo al primer ítem, no al de mayor valor | **Falla** (4 de 10) | Por valor; por unidad con el mayor valor en segundo lugar |
| M04 | "Por unidad" reparte por valor | **Falla** (2 de 10) | Por unidad 1/1/1; flete y aduana juntos |
| M05 | Costo real sin el prorrateo | **Falla** (1 de 10) | Costo unitario real 2,5200 / 10,0450 / 10,0300 |
| M06 | Promedio calculado con `Number` y `Math.round` | **Falla** (1 de 10) | 2,16685 → 2,1668 |
| M07 | Costos unitarios mitad hacia arriba | **Falla** (1 de 10) | 2,16685 → 2,1668 |
| M08 | Promedio = último costo, sin ponderar | **Falla** (3 de 10) | Tres compras; compra tras salidas; 2,16685 |

**Stock (signo, permisos, ubicación y costos; M09 unitario, el resto contra la API y PostgreSQL):**

| # | Mutación | Resultado | Test que la detecta |
|---|---|---|---|
| M09 | Signo de la salida invertido | **Falla** (1 de 4) | La venta sale |
| M10 | Signo de la salida invertido (integración) | **Falla** (2 de 10) | Compra tras salidas; dos salidas a la vez |
| M11 | Sin cerrojo `FOR UPDATE` | **Sobrevivía** (10 de 10); **falla** desde 53baeb7 (1 de 11) | Dos entradas a la vez (test agregado por esta mutación) |
| M12 | Sin comprobar el saldo antes de la salida | **Sobrevive** (10 de 10), por diseño | — |
| M13 | Sin cerrojo ni comprobación previa | **Sobrevive** (10 de 10), por diseño | — |
| M14 | Sin cerrojo, sin comprobación y sin traducir el `CHECK` | **Falla** (2 de 10) | Dos salidas a la vez (error 500 en vez de `INSUFFICIENT_STOCK`); ajuste que deja negativo |
| M15 | El promedio no se actualiza tras una entrada | **Falla** (3 de 10) | Tres compras; compra tras salidas; ajustes |
| M16 | La salida de venta se valora en 0 | **Falla** (1 de 10) | Compra tras salidas (kardex) |
| M17 | El ajuste acepta un costo con promedio ya fijado | **Falla** (1 de 10) | Ajustes (`COST_NOT_ALLOWED`) |
| M18 | Compra sin exigir `compra.confirmar` | **Falla** (1 de 10) | Compras, 403 |
| M19 | `GET /compras/:id` sin ocultar costos | **Falla** (1 de 10) | Sin `producto.ver_costo` no viaja ningún costo |
| M20 | Acepta otra ubicación al dar de alta stock | **Falla** (1 de 10) | `LOCATION_MISMATCH` |
| M21 | La base sin el `CHECK` de saldo no negativo | **Falla** (2 de 8) | Saldo negativo; dos salidas a la vez desde dos conexiones (`packages/db`) |

**Por qué M12 y M13 sobreviven, y está bien:** la salida tiene tres barreras.

1. El cerrojo serializa los movimientos del producto en la sucursal.
2. El servicio compara el saldo antes de insertar.
3. La base rechaza un saldo negativo (`CHECK`), y ese error se traduce al mismo `409 INSUFFICIENT_STOCK`.

Quitar la 1 o la 2 no cambia lo que ve el cliente; quitar las tres (M14) sí. M21 prueba que la 3 sola es imprescindible.

**M11 sobrevivía y reveló un hueco:** el cerrojo también protege el **promedio** cuando entran dos compras del mismo producto a la vez. Con el `CHECK` no alcanza, porque las entradas no dejan saldo negativo. Se agregó el test "dos entradas a la vez se ponderan una después de la otra" (promedio 6,4286 en cualquier orden) y M11 pasó a fallar.


**Anulación (agregadas el 2026-11-17; A01–A05 unitarias, A06–A10 contra la API y PostgreSQL):**

| # | Mutación | Resultado | Test que la detecta |
|---|---|---|---|
| A01 | La anulación suma en vez de restar | **Falla** (4 de 15) | 5,0000; 3,5000; 1,0004 |
| A02 | Retira al promedio, no al costo original | **Falla** (4 de 15) | 5,0000; 3,5000; 1,0004 |
| A03 | Divide por el saldo de antes | **Falla** (3 de 15) | 5,0000; 3,5000; 1,0004 |
| A04 | No rechaza el promedio negativo | **Falla** (1 de 15) | −43 |
| A05 | Con saldo 0 calcula igual | **Falla** (1 de 15) | Saldo 0 |
| A06 | Anular una entrada no recalcula (la regla anterior) | **Falla** (3 de 17) | Vuelve a 5; retira a su costo (3,5); rechazo del negativo |
| A07 | No rechaza el promedio negativo | **Falla** (1 de 17) | Rechazo del negativo |
| A08 | Se puede anular dos veces | **Falla** (1 de 17) | `ALREADY_CANCELLED` (sin la comprobación, la base da un 500) |
| A09 | Se puede anular una anulación | **Falla** (1 de 17) | `CANNOT_CANCEL_CANCELLATION` |
| A10 | La anulación no invierte el signo | **Falla** (6 de 17) | Los tests de anulación |

## 4b. Rendimiento de `GET /stock` (medido el 2026-11-17)

`stock-performance.int.test.ts` con `SISREP_PERF=1`. En local, con Docker Desktop degradado (un `initdb` tardaba unos 2 minutos).

- **Datos:** 50.000 productos con stock y costo en la central, 10.000 también en SC1 (60.000 filas de saldo) y 200 ubicaciones por sucursal.
- **Medición:** 200 peticiones por forma de consulta, 4 a la vez, con el ADMIN y tras 10 de calentamiento.
- **Carga:** 90 s.

| Consulta | p50 | **p95** | p99 |
|---|---|---|---|
| Un producto en una sucursal | 10,1 ms | **18,2 ms** | 34,9 ms |
| Un producto en todas las sucursales | 10,1 ms | **15,1 ms** | 25,3 ms |
| Sin producto, una sucursal (hasta 500 filas) | 76,1 ms | **139,6 ms** | 218,8 ms |
| Sin producto ni sucursal (hasta 500 filas) | 90,1 ms | **129,9 ms** | 154,2 ms |

**Lectura de los números:**

- **Por producto, que es el uso del mostrador:** p95 menor a 20 ms.
- **Listado sin producto:** devuelve 500 filas, con una subconsulta de saldo por fila. Su p95 es de unos 130–140 ms y el p99 llega a 219 ms.
- **No hay un objetivo de tiempo fijado** para este endpoint. El del buscador es de 300 ms (CLAUDE.md §7).
- **Medición local:** es una sola corrida, sin CI, y el listado no está paginado.

## 5. Supuestos

Están en `docs/decisiones-piloto.md`, sección "Inventario y compras: supuestos del responsable (2026-11-17)", de IC-1 a IC-17, con las contradicciones C-4 y C-5 frente a ADR-004 (aceptado, no se editó). Los más importantes:

- **IC-1 y C-4:** el residuo del reparto va al ítem de mayor valor, como se pidió. ADR-004 manda el mayor resto.
- **IC-2 y C-5:** costos con 4 decimales mitad al par, e importes del reparto mitad al par. ADR-004 pide mitad hacia arriba para los importes.
- **IC-4:** la compra nace confirmada y exige cuatro permisos.
- **IC-7:** ubicación en texto, en mayúsculas, una por producto y sucursal. Otra ubicación se rechaza.
- **IC-10:** la venta y los ajustes van al promedio. El costo propio en un ajuste solo vale para la primera entrada sin costo.
- **IC-11 (revisado el 2026-11-17):** anular una entrada la retira a su costo original y recalcula el promedio. Con saldo 0 no cambia; si daría negativo, se rechaza.

## 6. Hallazgos de la revisión de seguridad automática, ya corregidos

| Commit revisado | Hallazgo | Corrección |
|---|---|---|
| 7bba7cd | `cost_history` no ataba sucursal y producto a su movimiento | fb6bc15: FK compuesta (organización, movimiento, producto, sucursal) y FK a la sucursal; lo mismo para `purchase_item`, que además queda atado a la sucursal de su compra. Test nuevo en la base |
| 8c47a71 | Un ajuste podía fijar cualquier costo y mover el promedio | cb71f2a: costo propio solo en la primera entrada sin costo y con `compra.registrar_costo`; las salidas siempre al promedio. Tests de 403 y `COST_NOT_ALLOWED` |
| 8c47a71 | La compra nacía confirmada sin `compra.confirmar` | cb71f2a: se exige `compra.confirmar`. Test de 403 |

## 7. Lo que no se pudo verificar

- **CI de GitHub:** no corrió. GitHub no arranca trabajos por la facturación de la cuenta, y la rama no se subió (sin push ni PR, como se pidió). Todo lo de este informe es local, en Windows con Docker Desktop.
- **Suites completas de integración, en local y de a un archivo por vez:**
  - `packages/db`: 75 de 75.
  - API: 189 de 190 en la primera corrida. Falló el barrido dinámico de costos (B6-14), porque las rutas nuevas con parámetro no tenían dato. Se corrigió en 8e24cca y el archivo pasa solo (4 de 4). El resultado de la segunda corrida completa está al final de esta sección.
- **Mutaciones M12 y M13:** sobreviven por diseño (ver la sección 4). No hay un test que distinga la comprobación previa del servicio del `CHECK` de la base, porque las dos dan la misma respuesta.
- **Anulación:** tiene tests (sección 2b) pero no endpoint. Los tests de integración de la anulación no se vieron fallar antes de implementar, porque Docker no levantaba; lo cubren las mutaciones A06 a A10.
- **Devolución (`RETURN`):** se valora al costo que indique la venta o al promedio. No hay módulo de ventas, así que no está probada por la API; solo su signo, en el test unitario.
- **Venta:** no hay endpoint. Las salidas de venta de los tests se hacen llamando al servicio.
- **Rendimiento:** `GET /stock` se midió una vez en local (sección 4b), no en CI. El listado sin producto no está paginado: devuelve hasta 500 filas.
- **Prueba basada en propiedades:** ADR-004 pide fast-check. Se usó un generador propio con semilla fija (1.000 compras), sin dependencia nueva.
- **Configuración regional de PostgreSQL:** no se comprobó cómo afecta a los códigos de ubicación con letras fuera de ASCII. La normalización a mayúsculas la hace JavaScript.
- **IMP-21:** no se hizo (IC-17).
- **Orden de trabajo:** los casos numéricos y sus tests se escribieron antes que el código y se vieron fallar. Los tests de integración de la API se escribieron **después** de los servicios y pasaron a la primera, salvo los que agregaron las revisiones. Su capacidad de detectar errores está medida por las mutaciones M10 a M20, no porque se hayan visto fallar antes.

**Segunda corrida completa de la API, después de 8e24cca:** 16 archivos, **190 de 190**.

- **Verificación final (2026-11-18), después del rebase (sin cambios: `main` sigue en 61ba5de y #69 no está fusionado):**
  - Unitarias: API 283 de 283, web 211 de 211.
  - `packages/db`: 75 de 75.
  - Integración de la API: 195 de 197, con 1 omitido (la medición, que pide `SISREP_PERF=1`) y **1 fallo en `auth.int.test.ts`**. Ese archivo no lo toca esta rama, y su fallo es intermitente:
    - En la rama falló 3 veces de 4, y cada vez fue otro test, siempre de concurrencia o de ventanas de tiempo del rate limit.
    - En `main` pasó la única vez que se corrió.
    - Con Docker así de lento lo atribuyo a la máquina. No está probado: hace falta CI o una máquina sin esa carga.

## 8. Guía de lectura, de mayor a menor riesgo

Tiempos estimados para una lectura atenta, a unas 15 líneas por minuto en código con reglas de dinero o de concurrencia, y a unas 30 en el resto.

| # | Archivo | Líneas | Por qué leerlo primero | Tiempo |
|---|---|---|---|---|
| 1 | `apps/api/src/modules/inventory/internal/stock.service.ts`, `recordMovement`, `cancelMovement` y `movementCost` (líneas 91–300) | 474 | Concurrencia (cerrojo, comprobación de saldo y traducción del `CHECK`), qué costo lleva cada movimiento y promedio | 25 min |
| 2 | `packages/db/migrations/0014_inventory_purchasing.sql`, desde el trigger hasta el final (líneas 176–244) | 244 | El trigger del saldo (`SECURITY DEFINER`), los privilegios revocados y las tablas inmutables | 10 min |
| 3 | `packages/shared/src/costing.ts` | 123 | Todo el dinero: reparto con residuo, costo real y promedio, mitad al par | 10 min |
| 4 | `apps/api/src/modules/purchases/internal/purchase.service.ts` | 201 | Permisos de la compra, orden de las operaciones en la transacción y auditoría | 10 min |
| 5 | `packages/db/src/schema/inventory.ts` y `purchasing.ts` | 394 | Claves compuestas, `CHECK` de signo y anulación única | 15 min |
| 6 | `apps/api/src/modules/inventory/internal/stock.controller.ts` | 220 | Permiso por sucursal en el handler, costo de ajuste solo con `compra.registrar_costo` y campos sensibles | 8 min |
| 7 | `apps/api/src/modules/purchases/inventory-purchases.int.test.ts` | 433 | Cómo se prueba la concurrencia y la ausencia de costos | 15 min |
| 8 | `packages/db/src/inventory.int.test.ts` | 252 | La prueba de concurrencia directa en la base | 8 min |
| 9 | `apps/api/src/modules/purchases/costing.test.ts` | 131 | Los casos a mano | 5 min |
| 10 | `apps/api/src/modules/inventory/internal/movement-rules.ts` | 45 | Signo por tipo | 2 min |
| 11 | `apps/api/src/modules/purchases/internal/purchase.controller.ts`, ambos `schemas.ts` | 238 | Validación de entrada (texto con punto decimal, enteros, límites) | 8 min |
| 12 | `apps/api/src/infra/audit/allowlists.ts`, `packages/shared/src/audit-actions.ts`, módulos e `index.ts` | ~40 | Registro de acciones y módulos | 3 min |

Total: unas 2 horas. El `0014_snapshot.json` (4.500 líneas) lo genera `drizzle-kit` y no hace falta leerlo.

## 9. Commits

Rama local `feat/inventario-compras`, sin subir. Del más viejo al más nuevo:

| Commit | Qué |
|---|---|
| c7ee3de | Cálculo: reparto, costo real y promedio, con los casos a mano |
| 7bba7cd | Migración 0014 y tests de la base |
| fb6bc15 | Historial de costo e ítems de compra atados a su movimiento (revisión de seguridad); reglas de signo |
| 8c47a71 | Módulos de inventario y compras: servicios, endpoints, permisos y auditoría |
| cb71f2a | Costo de ajuste restringido y `compra.confirmar` (revisión de seguridad); 4 decimales en las respuestas; tests de integración |
| ac89eab | Lint del test de integración (el commit anterior entró con lint fallando: el `\| tail` se tragó el código de salida) |
| 3f9237b | Formato del journal y del snapshot |
| 53baeb7 | Test de dos entradas simultáneas (por la mutación M11) |
| 8e24cca | Barrido de costos con datos para las rutas con parámetro |
| 802e6bb | Informe y supuestos IC-1 a IC-17 en `docs/decisiones-piloto.md` |
| 0779d9a | Anular una entrada recalcula el promedio retirándola a su costo; tests de anulación y medición de `GET /stock` |
| 9e1213e | Tiempo de arranque de la base de prueba configurable (`SISREP_TEST_DB_STARTUP_MS`); IC-11 con la regla nueva |
| (este) | Informe actualizado con la anulación, la medición y la verificación |

