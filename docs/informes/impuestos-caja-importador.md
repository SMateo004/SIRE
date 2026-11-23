# Informe: IVA e IT con vigencia, cierre de caja real e importador hasta el stock inicial

Rama `feat/impuestos-caja-importador` en `C:\w5`, creada desde `4b01943` (`feat/configuracion-caja`). Fecha: 2026-11-22. Sin push.

## Decisiones del responsable (2026-11-22)

Se pidieron antes de escribir código, porque cambiaban lo que se construía:

| Pregunta | Respuesta |
|---|---|
| Alcance del importador | La cadena completa, sin endpoints: lote, validación, seco, resumen y aplicación |
| Quién cierra la caja | Permiso nuevo `caja.cerrar`, de sucursal, solo para ADMIN |
| Vigencia de las tasas | Desde ya o programada; nunca en el pasado |
| Devoluciones anteriores sin forma de reintegro | Se migran como efectivo |
| Ubicaciones nuevas del importador (pedido posterior) | El lote en seco las lista y aplicar exige aceptarlas |

## Guía de lectura por riesgo

El orden va de mayor a menor riesgo:
- primero, lo que mueve stock o dinero y no se puede deshacer;
- después, lo que cambia permisos o tasas;
- al final, lo que no se verificó.

### 1. Riesgo alto: el importador escribe productos y stock inicial

- **Qué hace:** `ImportBatchService.apply` crea en una sola transacción:
  - las marcas, categorías y ubicaciones aceptadas;
  - los productos en `PRICE_PENDING`, con sus códigos y ubicación;
  - un movimiento `INITIAL_STOCK` por fila con cantidad mayor que 0, con costo, usuario y motivo.
- **Lo que protege:**
  - Un cerrojo `FOR UPDATE` sobre el lote: dos aplicaciones a la vez quedan una detrás de la otra, y la segunda recibe `IMPORT_BATCH_APPLIED`.
  - Una falla a mitad hace rollback de todo: productos, movimientos, marcas, estado del lote y auditoría.
  - El saldo sale del kardex, como siempre: el test comprueba que es la suma de los movimientos.
  - Un lote con errores no se aplica; el mismo archivo (mismo SHA-256) no entra dos veces.
- **Lo que hay que revisar:**
  - Una fila con un código interno que ya existe se omite: no crea producto ni stock (MW-15). Si el dueño quería sumar stock a productos existentes, esto cambia.
  - Sin código interno, un OEM o código de proveedor repetido crea otro producto y solo se advierte (Q-3, propuesta pendiente).
  - Para dejar una sola auditoría por lote, `ProductsService.createIn` recibe `{ audit: false }`. Es la única vía que crea productos sin `product.created`.
- **Dónde leer:**
  - `apps/api/src/modules/catalog-import/internal/import-batch.service.ts` (`apply`, `matchExisting`, `resolveNames`, `newLocations`)
  - `apps/api/src/modules/catalog/internal/products.service.ts` (`createIn`)
  - `packages/db/migrations/0021_import_batch.sql` y `0022_import_new_locations.sql`
  - `apps/api/src/modules/catalog-import/import-batch.int.test.ts`
- **Mutaciones que lo cubren:** IM-01 a IM-13.

### 2. Riesgo alto: el kardex tiene un tipo de movimiento nuevo

- **Qué cambió:** `INITIAL_STOCK` se agregó al enum `stock_movement_type` y a la regla de signo de la base (siempre positivo). En el código es una entrada con costo obligatorio, como la compra.
- **Detalle técnico:** la regla de signo compara el tipo como texto (`type::text`), porque PostgreSQL no deja usar un valor de enum en la misma transacción que lo crea. Se cambió en el esquema de Drizzle y en la migración, así que el snapshot coincide.
- **Contrato:** la respuesta del kardex (`GET /stock/:id/kardex`) admite el tipo nuevo.
- **Dónde leer:** `apps/api/src/modules/inventory/internal/movement-rules.ts`, `stock.service.ts` (`movementCost`) y `schemas.ts`.

### 3. Riesgo alto: cierre de caja (dinero contado, inmutable)

- **Ruta:** `POST /caja/cierres` pide `caja.cerrar`, en la sucursal activa (ruta) y en la del cierre (servicio).
- **Qué guarda:**
  - La API calcula el esperado, el mismo del reporte del día. El cliente solo manda lo contado.
  - Guarda la diferencia (contado menos esperado) y la caja por forma de pago.
  - Con diferencia, el motivo es obligatorio.
- **Una vez por día:** cada sucursal cierra un día una sola vez. Corregir es otro cierre que apunta al vigente, siempre con motivo. Dos índices únicos de la base lo respaldan aunque falle el servicio.
- **Inmutable:** `REVOKE` y un trigger `forbid_mutation`.
- **Devoluciones:** guardan su forma de reintegro (`refund_method`) y solo las de efectivo bajan el efectivo esperado. Las anteriores quedaron en `CASH`.
- **Lo que hay que revisar:**
  - Cerrar no bloquea ventas: el reporte avisa con `changedSinceClose`.
  - Se puede cerrar un día pasado, no uno futuro.
- **Error encontrado y corregido:** la diferencia negativa (faltante) hacía fallar la lectura del cierre con 500, porque `money()` no acepta negativos. Lo encontró el test de integración.
- **Dónde leer:**
  - `apps/api/src/modules/sales/internal/cash-close.service.ts` y `daily-report.service.ts`
  - `packages/db/migrations/0020_cash_close.sql`
  - `apps/api/src/modules/sales/cash-close.int.test.ts`
  - En la web: `apps/web/src/screens/cash/CashScreen.tsx` (`CloseForm`)
- **Mutaciones que lo cubren:** CC-01 a CC-07, W-24, W-25 y RP-02.

### 4. Riesgo medio: IVA e IT versionados (cambian el margen de cada venta nueva)

- **Tabla:** `tax_rule` (migración 0019, ADR-015).
  - Un cambio es una vigencia nueva, desde ya o programada, nunca en el pasado (422).
  - Hay a lo sumo un cambio programado (409); se anula con motivo antes de que empiece.
  - La base no deja editar ni borrar una vigencia, ni anular una que ya empezó.
- **Migración de datos:** las tasas que estaban en `organization_setting` pasaron a ser la primera vigencia, desde la creación de la organización. La clave vieja se borró.
- **Congelamiento:** la venta y la cotización leen las tasas vigentes en su propio instante (el mismo reloj que fecha la venta) y las congelan, como ya hacían. Una cotización vieja convertida hoy da una venta con la tasa de hoy; la cotización no cambia.
- **Lo que hay que revisar:**
  - No se guarda el id de la regla en la línea, solo la tasa (ADR-015 pedía `tax_snapshot` con el id).
  - Sin ninguna vigencia, la venta usa los valores de D-04 (13 % y 3 %), como antes.
- **Dónde leer:**
  - `apps/api/src/modules/settings/internal/settings.service.ts`
  - `taxesAt` en `apps/api/src/modules/sales/internal/postgres/postgres-ports.ts`
  - `packages/db/migrations/0019_tax_rule.sql`
  - `apps/api/src/modules/settings/settings.int.test.ts`
- **Mutaciones que lo cubren:** TX-01 a TX-05, W-23 y CF-03.

### 5. Riesgo medio: permiso nuevo y conteos

- `caja.cerrar` entra al catálogo de `@sisrep/shared` y a la base (migración 0020), con la fila de ADMIN.
- Los tests de conteo de permisos se actualizaron. El del seed ahora calcula el número desde el catálogo, en vez de un número fijo.
- La prueba de actualización de 0013 excluye de su huella los permisos que agregan migraciones posteriores.

### 6. Lo que no se verificó

- **Sin CI ni push:** todo corrió en local.
- **Importador sin endpoints:** no se probó por HTTP. Los tests llaman al servicio con el contexto de auditoría que pondría la petición.
- **Sin reversión del lote** (IMP-25 a IMP-27) **ni pantallas del importador** (IMP-28 a IMP-31).
- **Rendimiento:** no se midió el importador con 50.000 filas (IMP-17); los tests usan lotes chicos.
- **Docker:** se cayó a mitad del trabajo (WSL colgado, C: al 98 % y poca memoria). Las partes 2 y 3 se escribieron sin base y se verificaron después, cuando Docker volvió.

## Commits

| Commit | Contenido |
|---|---|
| `614d461` | IVA e IT versionados con vigencia, congelados por venta y cotización; pantalla de configuración; TX-01 a TX-05 y W-23 |
| `2f1d0ad` | Cierre de caja real e inmutable, forma de reintegro de las devoluciones, `caja.cerrar`; CC-01 a CC-07, W-24 y W-25 |
| `3d7cfb6` | Importador: lote, validación, seco, resumen y aplicación a stock inicial; IM-01 a IM-11 |
| `c373002` | El lote en seco lista las ubicaciones nuevas y aplicar exige aceptarlas; IM-12 e IM-13 |
| `fe2e447` | El conteo de permisos del seed sale del catálogo |
| (este) | Supuestos MW-14 a MW-16, MW-11, MW-13 e IC-17 actualizados; CC-01 con la tabla de rutas y CC-06 por diseño; informe |

## Regresión (en serie)

- **Estáticos:** typecheck, lint y formato limpios.
- **Web unitarios:** 36 archivos, 363 tests.
- **API unitarios:** 40 archivos, 394 tests.
- **Integración de `packages/db`:** 8 archivos, 76 tests.
- **Integración de la API:** 34 archivos.
  - En la corrida completa, 303 pasaron, 1 se omitió (el de rendimiento) y 2 fallaron en `cli.int.test.ts`, por el conteo de permisos.
  - Corregidos en `fe2e447`, ese archivo pasó entero (17 tests). No se repitió la corrida completa de integración.
- **E2E:** 18 de 18, en 6,6 min. La base de los E2E la armó `scripts/e2e-db.sh`.

## Mutaciones

Se corrieron las 163 del script (`node scripts/mutations.mjs`, desde `apps/api`): las 135 anteriores y 28 nuevas (TX-01 a TX-05, W-23, CC-01 a CC-07, W-24, W-25 e IM-01 a IM-13).

| Grupo | Muertas | Notas |
|---|---|---|
| A: costeo, kardex y compras | 21 de 22 | A-M12 sobrevive por diseño |
| AN: anulación de compras | 10 de 10 | |
| P: paginación y stock | 6 de 6 | |
| I, F, R, D | 16 de 16 | |
| C: catálogo | 20 de 21 | C-M20 sobrevive por diseño |
| B: ventas | 20 de 21 | B-M12 retirada |
| M-C7 | 1 de 1 | |
| S: buscador | 8 de 8 | |
| W: web | 25 de 25 | W-23 a W-25 nuevas |
| CF: configuración | 4 de 4 | |
| RP: reporte del día | 4 de 4 | |
| TX: impuestos con vigencia | 5 de 5 | nuevas |
| CC: cierre de caja | 6 de 7 | CC-06 sobrevive por diseño |
| IM: importador | 13 de 13 | nuevas |
| **Total** | **159 de 163** | 3 sobreviven por diseño, 1 retirada; **ningún superviviente inesperado** |

**Supervivientes, las tres esperadas:**
- **A-M12** (sin comprobar el saldo antes de la salida): el `CHECK` de la base rechaza igual el saldo negativo, con el mismo 409.
- **C-M20** (margen de categoría sin el chequeo de `precio.editar` en el servicio): la ruta ya exige el permiso.
- **CC-06** (0020 sin el trigger que hace inmutable el cierre): el `REVOKE` sigue impidiendo a `app_rw` editar o borrar un cierre, y el test corre como `app_rw`. El trigger protege del dueño de la tabla, que ningún test usa.

**Retirada:** B-M12 (anular fuera de la jornada): esa regla no existe desde el 2026-11-17.

**Lo que se ajustó después de la corrida completa:**
- **CC-01** (la ruta de cierre con `reporte.ver`) sobrevivió: el servicio vuelve a pedir `caja.cerrar`, así que por HTTP no se distingue. Se agregó a sus suites el test de la tabla de rutas, que sí lo ve; repetida, muere.
- **C-M15** dio «error de carga»: falló el arranque de un contenedor en el `beforeAll` de otro archivo de la misma suite. Repetida sola, muere.
- **CC-06** se marcó como «sobrevive por diseño», con el motivo en el script.

**Estado después de la corrida:** el árbol de trabajo quedó limpio (salvo los documentos de este informe) y no quedaron contenedores de prueba.
