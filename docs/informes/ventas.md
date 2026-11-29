# Informe: módulo de ventas (HITO Venta)

## Estado vigente (2026-11-18, segunda parte): precio aprobado, importador y flujo completo

Prevalece sobre todo lo que sigue. Rama local `feat/inventario-ventas`, sin push, sin fusionar y sin `--no-verify`.

### Qué se hizo

| Pedido | Resultado | Commits |
|---|---|---|
| F13: precio aprobado con permiso, historial y auditoría | `price_history` (migración **0016**) de solo inserción: el precio vigente es la última fila. `POST /productos/:id/precio` exige `precio.editar`, toma un cerrojo del producto, lo pasa a `SELLABLE` y deja `price.changed` en la auditoría. `GET /productos/:id/precios` muestra el vigente y el historial, con `producto.ver` | `f2366f3` |
| Conectar el catálogo de ventas | El catálogo pide el precio vigente a `PricingService` (no lee la tabla de otro módulo). **La venta ya no responde 409** cuando el producto tiene precio aprobado; sin precio, sigue en 409, que es la regla de F13 | `f2366f3` |
| C-6: importador a mitad hacia arriba | `roundDecimalHalfUp` reemplaza a `roundDecimalHalfEven`. Casos: 1,23445 → 1,2345; 1,23465 → 1,2347; 0,00005 → 0,0001. Los tres tests **se vieron fallar** antes del cambio. C-6 cerrada | `bd419b3` |
| Flujo completo por la API real | Sin reemplazar ningún proveedor: compra 10 a 40 con flete 2,00 (costo real 40,2000) → stock 10 → sin precio, 409 → precio 100 → venta de 3 (stock 7) → anulación (stock 10 de nuevo con `CANCELLATION`) → devolución parcial en F-01 al costo congelado → cotización impresa en BOB y convertida → **el saldo final es la suma de los movimientos** | `13ecece` |

Todo el sistema redondea ahora mitad hacia arriba, ADR-004: costeo, inventario, ventas y también el importador.

### Pruebas y regresión completa

- **Unitarios:** API 348 y web 211, con formato, lint, tipos, build y `drizzle-kit check` limpios.
- **Integración contra PostgreSQL, en una corrida final limpia:**
  - Base: 75 de 75, en 7 archivos.
  - API: **213 de 213**, en 21 archivos, incluidos F13 (6), el flujo completo (8) y el barrido de campos sensibles con la ruta nueva.
- **Mutaciones nuevas, todas muertas:**
  - **I-M01:** el importador vuelve a mitad al par.
  - **F-M1:** fijar el precio no vuelve vendible al producto.
  - **F-M2:** ventas ignora el precio.
  - **F-M3:** fijar el precio con `producto.ver`.
  - **F-M4:** el vigente pasa a ser el primero del historial.

  F-M3 **sobrevivía** en la primera corrida; agregué un usuario con `producto.ver` y sin `precio.editar`. Las 43 mutaciones anteriores de inventario y ventas no se repitieron en esta ronda.
- **La regresión completa encontró dos olvidos míos**, ya corregidos: `schema.int` no listaba `price_history`, y el barrido dinámico no tenía datos para `GET productos/:id/precios`.

### Hallazgo que necesita decisión

El rol **Vendedor** del seed es de sucursal e incluye `producto.ver`, que es un permiso de **organización**. Un rol de sucursal no otorga permisos de organización, así que el vendedor **no puede** usar `producto.ver`: recibe 403 al ver el historial de precios. No cambié el modelo de permisos. Las salidas son dos: que `producto.ver` pase a ser de sucursal, o que el vendedor reciba también un rol de organización.

### Supuestos nuevos (V-19 en `docs/decisiones-piloto.md`)

- **Precio uno por uno:** el lote de aprobación con precios sugeridos (`price_batch`, ADR-017 §3) queda para después.
- **Historial sin margen:** el costo es por sucursal y el precio es de la organización.
- **Lectura del historial:** con `producto.ver`.

### Lo que no se pudo verificar

- **Dos cambios de precio simultáneos:** el cerrojo existe, pero ningún test lo prueba.
- **Alta de productos y margen mínimo:** no tienen API todavía; en los tests entran por SQL.
- **Aviso de margen tras una reimportación** (F13, paso 5) y **precio sugerido:** no se construyeron.

### Guía de lectura, de mayor a menor riesgo

| # | Qué leer | Por qué | Tiempo |
|---|---|---|---|
| 1 | `packages/db/migrations/0016_pricing.sql` | Migración nueva: tabla, CHECK y el trigger de solo inserción escrito a mano | 10 min |
| 2 | `apps/api/src/modules/pricing/internal/pricing.service.ts` | Fija el precio que cobra cada venta: cerrojo, `SELLABLE`, auditoría y la consulta del precio vigente (`DISTINCT ON`) | 15 min |
| 3 | `apps/api/src/modules/sales/internal/postgres/inventory-catalog.ts` (`pricedCatalog`) y `sales.module.ts` | Por aquí entra el precio a la venta | 10 min |
| 4 | `apps/api/src/modules/pricing/internal/pricing.controller.ts` | Permisos de las dos rutas y validación del precio; junto con el hallazgo de permisos | 10 min |
| 5 | `packages/shared/src/money.ts` y `catalog-import/internal/normalize-row.ts` | Cambio de redondeo del importador (C-6) | 5 min |
| 6 | `apps/api/src/modules/sales/full-flow.int.test.ts` | El recorrido completo; sirve para ver cómo encajan los módulos | 15 min |
| 7 | `apps/api/scripts/mutations.mjs` (I-M01, F-M1 a F-M4) | Qué protege cada test nuevo | 5 min |
| 8 | `docs/decisiones-piloto.md` (V-19 y C-6) | Decisiones que el dueño puede revertir | 5 min |

**Total estimado:** unos 75 minutos.

---

## 0. Estado vigente (2026-11-18): ventas integrada con inventario y compras

Esta sección prevalece sobre las siguientes, que describen la entrega del 2026-11-17 sin Docker ni inventario. Rama **`feat/inventario-ventas`**: sale de `feat/inventario-compras` (A) y trae `feat/ventas` (B) con un merge. Commits locales, sin push, sin fusionar en `main`, sin `--no-verify`.

### Respuestas directas

| Pregunta | Respuesta |
|---|---|
| ¿Redondeo unificado? | **Sí, mitad hacia arriba (ADR-004), en costeo, inventario y ventas.** El reparto de costos adicionales usa el **método del mayor resto** de ADR-004: trunca al centavo y da los centavos que faltan a los mayores restos (C-4 y C-5 resueltas). **Excepción:** el importador sigue redondeando el costo leído de Excel **mitad al par** (Q-5); queda registrado como C-6, sin cambiar |
| Número de la migración de ventas | **`0015_sales`**, encadenada a `0014_inventory_purchasing` de A. Las 58 sentencias de la 0014 anterior quedaron idénticas, más 2 FK nuevas (`sale_item.location_id` y `sale_return.location_id` → `location`); la parte escrita a mano se conserva |
| Mutaciones que sobreviven | **Una, por diseño: A-M12** (el kardex sin la comprobación previa de saldo), porque el `CHECK` de la base rechaza igual el saldo negativo con el mismo 409. B-M12 quedó **retirada**: la regla de anular el mismo día ya no existe. Las otras 41 mueren |
| Regresión completa | **Toda en verde.** Formato, lint, tipos, build y `drizzle-kit check`; unitarios: API 347, web 211; integración contra PostgreSQL: base 75 de 75 (7 archivos), API 199 de 199 (19 archivos) |

### Qué se hizo en la integración

1. **Merge** (`98c24ea`): nueve conflictos, todos listas a las que las dos ramas agregaban entradas, más los metadatos de la 0014. Se conservó lo de ambas y ventas pasó a `0015_sales`.
2. **Redondeo y reparto** (`31fae2d`): `packages/shared/src/costing.ts` pasa a mitad hacia arriba y al mayor resto. Casos rehechos a mano: flete 0,10 por valor sobre 10/20/10 da 0,03 / 0,05 / 0,02; por unidad sobre 4/2/1 da 0,06 / 0,03 / 0,01; costo real 2,5225 / 10,0400 / 10,0300; promedio 2,16685 → 2,1669.
3. **Ventas sobre el kardex** (`5bef2a8`): la venta registra `SALE_EXIT`, la anulación anula cada salida con `CANCELLATION` al mismo costo, y la devolución registra `RETURN` al costo congelado. Sin respuestas 503: el catálogo lee los productos reales con precio nulo (F13 no existe) y la venta responde 409 `PRODUCT_NOT_SELLABLE`. **La anulación ya no se limita al mismo día** (V-8).
4. **Cerrojo de costo al leer el stock:** ventas toma el mismo cerrojo que el kardex (`product_cost … FOR UPDATE`). Así, si entra una compra del mismo producto a la vez, el costo congelado en la línea es el mismo con que el kardex valora la salida.

### Tests contra PostgreSQL agregados

| Test | Qué demuestra |
|---|---|
| Dos ventas simultáneas de la última unidad | Una se vende; la otra recibe 409 `INSUFFICIENT_STOCK`. Una sola `SALE_EXIT`, una sola línea de venta |
| Anulación | Repone el saldo con `CANCELLATION`, que apunta a la salida original y tiene su costo. La segunda anulación se rechaza, y la base también impide editarla o borrarla |
| Devolución parcial a otra ubicación | 1 de 3 a la sucursal Norte, en una zona donde el producto no tenía lugar: `RETURN` al costo congelado (40), reembolso 98,0000. Después, el resto a la central y un rechazo por exceso |
| Compra y venta simultáneas del mismo producto | La compra queda esperando el cerrojo de la venta; el costo congelado y el de la salida son 40, y el promedio queda en 71,5789 después |
| Empleado sin `producto.ver_costo` por HTTP | Con login y rol reales, y todos los permisos de venta: ninguna de las 10 respuestas (ventas, devolución, anulación, cotizaciones, impresión y conversión) lleva costo ni margen |
| Barrido dinámico de `GET` (B6-14) | Ahora pasa también por `ventas/:id`, `cotizaciones/:id` e `imprimir`, con datos sembrados |

### Mutaciones (script `apps/api/scripts/mutations.mjs`)

Corrida completa de las 43 mutaciones; después se agregaron tests para las que sobrevivían y se repitieron.

| Sobrevivía | Por qué | Qué se hizo | Ahora |
|---|---|---|---|
| A-M03: centavos a la primera línea | Ningún caso dejaba el mayor resto fuera de las primeras líneas | Caso 3/3/1 por unidad: 0,04 / 0,04 / 0,02 | Muere |
| A-M06: promedio con `number` | Con 2,16685, `number` coincidía por casualidad con mitad hacia arriba | Caso 1 a 1,0000 más 1 a 4,0013: 2,50065 → 2,5007 (con `number`, 2,5006) | Muere |
| B-M18: leer stock sin cerrojo | El 409 lo garantiza el cerrojo del kardex; lo que se perdía (costo congelado igual al de la salida) no tenía test | Test de compra y venta simultáneas | Muere |
| A-M12: sin comprobación previa de saldo | Por diseño: el `CHECK` de la base da el mismo 409 | Nada | Sobrevive |

**Cambio respecto del informe de A:** A-M13 (sin cerrojo ni comprobación previa) figuraba como sobreviviente por diseño; ahora muere por el test de dos entradas simultáneas que A agregó en `53baeb7`.

### Lo que sigue sin verificar

- **Precio aprobado (F13):** no existe. Las ventas por la API real responden 409 hasta que exista; los tests reemplazan solo la fuente de precios.
- **Importador:** sigue redondeando mitad al par (C-6).
- **Concurrencia entre sucursales:** no se probó una transferencia ni una devolución a otra sucursal mientras se vende allí.
- **Docker compartido:** durante esta sesión otra sesión creó a mano el contenedor `diag-pg` y Docker Desktop se reinició solo una vez. Las corridas que fallaron por eso se repitieron completas.

---

Rama `feat/ventas`, desde `main` en `61ba5de`. Commits locales, sin push ni PR. Sesión del 2026-11-17, trabajada sin Docker porque la sesión A lo estaba usando.

## 1. Qué se construyó

| Pedido | Estado | Dónde |
|---|---|---|
| Venta rápida: agregar ítems, cobrar, descontar stock con kardex, factura física opcional, costo congelado y margen | Hecho, contra puertos | `apps/api/src/modules/sales/internal/domain/sale.ts`, `sales.service.ts` |
| Margen mínimo producto > categoría > global, interruptor en `organization_setting` desactivado por defecto, autorización con `venta.bajo_margen` y motivo en auditoría | Hecho | `domain/margin.ts`, `domain/sale.ts` (`authorizationFor`) |
| Anulación y devolución: nunca se borra, movimiento inverso, motivo, permisos, sin doble anulación, reposición en la sucursal y ubicación indicadas | Hecho | `domain/void-return.ts`, `sales.service.ts` |
| Cotización: crear, listar, convertir en venta e imprimir en HTML, en BOB, con IVA e IT de `organization_setting` | Hecho | `domain/quote.ts`, `domain/print.ts`, `quotes.service.ts` |
| Endpoints REST con validación y permisos | Hecho | `sales.controller.ts`, `quotes.controller.ts`, `schemas.ts` |
| Dinero con `decimal.js` y 4 decimales; el empleado sin `producto.ver_costo` no ve costo ni margen | Hecho, con test | `packages/shared/src/money.ts`, `@SensitiveFields` en cada ruta que devuelve una venta |

### Endpoints

Todos bajo `/api/v1`, con `@RequirePermission` (deniega por defecto) y entrada validada con `z.strictObject`.

| Ruta | Permiso | Respuesta |
|---|---|---|
| `POST /ventas` | `venta.crear` | 201, la venta |
| `GET /ventas/:id` | `venta.crear` en la sucursal de la venta | 200 o 404 |
| `POST /ventas/:id/anular` | `venta.anular` | 200; 409 si ya está anulada |
| `POST /ventas/:id/devolver` | `venta.devolver` en la sucursal donde se repone | 200 |
| `POST /cotizaciones` | `venta.crear` | 201 |
| `GET /cotizaciones` | `venta.crear` | 200, paginada por número |
| `GET /cotizaciones/:id` | `venta.crear` | 200 o 404 |
| `POST /cotizaciones/:id/convertir` | `venta.crear` | 201, la venta |
| `GET /cotizaciones/:id/imprimir` | `venta.crear` | 200, `text/html` con política de contenido sin scripts |

Las reglas incumplidas responden con un código estable en `error.code` (por ejemplo `INSUFFICIENT_STOCK`, `BELOW_MARGIN_AUTHORIZATION_REQUIRED`, `SALE_ALREADY_VOIDED`) y un mensaje en español.

### Diseño

- **Dominio puro** (`internal/domain`): funciones sin base de datos ni NestJS. Toda la aritmética pasa por `decimal.js`.
- **Puertos** (`internal/ports.ts`): catálogo con precio aprobado, inventario (saldo, ubicación única y movimientos), política de margen, configuración, repositorios, auditoría y nombres para la impresión. Cada caso de uso corre en una **unidad de trabajo**: venta, kardex y auditoría se escriben juntos o nada.
- **En memoria** (`internal/memory/memory-store.ts`): implementa todos los puertos y restaura el estado si el trabajo falla.
- **PostgreSQL** (`internal/postgres/postgres-ports.ts`): ventas, pagos, devoluciones, cotizaciones, política de margen, configuración, auditoría (`recordAuditEvent` en la misma transacción) y nombres. **Pendiente de ejecutar.**
- **Sin duplicar inventario:** el módulo de inventario de la sesión A no estaba en `main`. La venta define el puerto y pide movimientos `SALE`, `SALE_VOID` y `SALE_RETURN`; nunca escribe saldos. En la aplicación real, catálogo con precio e inventario responden 503 `MODULE_PENDING` hasta que existan.
- **Esquema** (`packages/db/src/schema/sales.ts`, migración `0015_sales` (era `0014_sales` antes de integrar inventario)): `margin_policy`, `sale`, `sale_item`, `sale_payment`, `sale_return`, `sale_return_item`, `quote` y `quote_item`. Nada se borra (REVOKE más trigger); líneas, pagos y devoluciones son de solo inserción; una venta solo cambia para anularse una vez o recibir su factura física. Cumple las reglas de crecimiento de `docs/decisiones-piloto.md`: `sale_payment`, `session_user_id`, `workstation_id` y `customer_id` nulos, moneda `BOB` por documento y método de autorización `SESSION`.
- **Auditoría:** seis acciones nuevas en el catálogo (`sale.created`, `sale.below_margin_authorized`, `sale.voided`, `sale.returned`, `quote.created`, `quote.converted`), con su lista de campos permitidos y ADR-021 actualizado.

## 2. Casos calculados a mano

Fórmula de `docs/decisiones-piloto.md`: margen = (neto − neto × IVA − neto × IT − costo) ÷ neto, con IVA 13 % e IT 3 %. Los resultados se calcularon antes del código y están como comentarios en `domain.test.ts`.

| Caso | Datos | Cálculo | Resultado |
|---|---|---|---|
| Obligatorio, compra con factura | Precio 100, costo neto 52,20 | (100 − 13 − 3 − 52,20) ÷ 100 | 31,80 % |
| Obligatorio, compra sin factura | Precio 100, costo 60 | (100 − 16 − 60) ÷ 100 | 24,00 % |
| Precedencia, producto | Global 20 %, categoría 25 %, producto 30 % | Gana el producto | 30 % (`PRODUCT`) |
| Precedencia, categoría | Otro producto de la misma categoría | Gana la categoría | 25 % (`CATEGORY`) |
| Precedencia, global | Producto de otra categoría o sin categoría | Gana el global | 20 % (`GLOBAL`) |
| Justo en el mínimo | Precio 100, mínimo 20 %, costo 64,00 | 100 × 0,84 − 20 = 64 | 20,00 %, **no** está bajo el mínimo |
| Un diezmilésimo debajo | Costo 64,0001 | (84 − 64,0001) ÷ 100 = 0,199999 | Se muestra 0,2000, pero **está** bajo el mínimo |
| Descuento | 2 × 50 = 100, descuento 10, costo 2 × 30 | (90 × 0,84 − 60) ÷ 90 = 15,6 ÷ 90 | 17,33 %, bajo el 20 % |
| IVA e IT del descuento | Neto 90 | 90 × 0,13 y 90 × 0,03 | 11,70 y 2,70 |
| Devolución parcial | 3 × 40 = 120, descuento 6, neto 114; se devuelve 1 | 114 × 1 ÷ 3 | Reembolso 38,0000 |

## 3. Tests

| Archivo | Tests | Qué cubre |
|---|---|---|
| `domain.test.ts` | 33 | Fórmula, precedencia, frontera, descuento, interruptor, reglas de la venta, anulación, devolución |
| `sales.service.test.ts` | 18 | Kardex con usuario, motivo y referencia; todo o nada; costo congelado; auditoría; tasas de la configuración; anulación; devolución en otra sucursal; cotización |
| `sales.http.test.ts` | 13 | Controladores reales con el guard, el interceptor de campos sensibles y el chequeo de rutas al arrancar; sesión y permisos falsos; almacén en memoria |
| `sales.postgres.int.test.ts` | 4 | **Pendiente de ejecutar** (ver §6) |

**Suite completa de la API:** 34 archivos y 327 tests en verde, con tipos, lint y Prettier limpios. Se actualizaron dos tests globales que existen para que alguien revise cada ruta y acción nueva: la tabla de rutas declaradas y la cantidad de acciones de auditoría.

**Tests vistos fallar antes del código:** las tres capas (dominio, servicios y HTTP) se corrieron antes de existir su implementación, y fallaron porque el módulo no existía. Es la evidencia más débil posible: un fallo de carga, no de aserción. La evidencia fuerte son las mutaciones de §4, donde cada regla rota hace fallar tests con nombre. **Excepción:** cotización e impresión se escribieron antes que sus tests.

## 4. Mutaciones por regla

`node apps/api/scripts/mutations-ventas.mjs` (desde `apps/api`) aplica cada mutación, corre los tests de ventas, exige que falle al menos uno y restaura el archivo. Un archivo de test que no carga no cuenta como test que falla. Corrida final, después del último cambio de esquema:

| ID | Regla mutada | Tests que fallan | Primer test que falla |
|---|---|---|---|
| M1 | Invertir la comparación de margen | 12 | `domain` › venta justo en el mínimo › costo 64,0001 |
| M2 | Frontera: justo en el mínimo cuenta como bajo | 1 | `domain` › costo 64,00: no está bajo el mínimo |
| M3 | Ignorar el interruptor (siempre apagado) | 6 | `domain` › costo 64,0001 con el interruptor encendido |
| M4 | Ignorar el interruptor (siempre encendido) | 5 | `domain` › descuento: totales, cargas y margen |
| M5 | Permitir la doble anulación | 3 | `domain` › una venta anulada no se anula dos veces |
| M6 | No congelar el costo | 1 | `service` › el costo congelado no cambia |
| M7 | Devolver a la ubicación de la venta, no a la indicada | 2 | `domain` › repone en la sucursal y ubicación indicadas |
| M8 | No comprobar que la ubicación sea la del producto | 1 | `service` › la ubicación tiene que ser la del producto (ADR-016) |
| M9 | Precedencia: categoría antes que producto | 1 | `domain` › nivel producto: 30 % |
| M10 | Olvidar el IT | 10 | `domain` › caso obligatorio: 31,80 % |
| M11 | Descuento sin `venta.descuento` | 1 | `domain` › sin venta.descuento se rechaza |
| M12 | Anular fuera de la jornada | 1 | `domain` › solo la misma jornada en La Paz |
| M13 | Devolver más de lo pendiente | 1 | `domain` › no más de lo vendido menos lo devuelto |
| M14 | El empleado ve el costo | 2 | `http` › el vendedor no ve costo ni margen |
| M15 | Anular con `venta.crear` | 1 | `http` › sin venta.anular: 403 |
| M16 | HTML sin escapar | 1 | `service` › el HTML escapa el texto del catálogo |
| M17 | Movimiento de venta con signo positivo | 5 | `domain` › congela costo, tasas, margen y ubicación |

**17 de 17 muertas.** Las cinco pedidas son M1, M3 y M4 (interruptor), M5, M6 y M7. **Ojo:** M2, M6, M8, M9, M11, M12, M13, M15 y M16 caen con un solo test cada una. Si ese test se borra o cambia, la regla queda sin protección.

## 5. Supuestos

Están en `docs/decisiones-piloto.md`, sección "Supuestos del HITO Venta", filas V-1 a V-18. Los que más pueden cambiar el comportamiento:

- **V-3:** IVA e IT salen de `organization_setting`, sin la tabla `tax_rule` versionada de ADR-015. Cada línea congela sus tasas, pero un cambio de tasa no deja historial propio.
- **V-6:** sin PIN, quien autoriza la venta bajo margen es quien la confirma. Con el interruptor encendido, un vendedor no puede vender bajo el mínimo si un ADMIN no inicia sesión.
- **V-8:** la anulación vale solo el mismo día calendario de La Paz, no por jornada de caja.
- **V-12:** no hay edición libre del precio; FLUJOS F7 la menciona "según permiso", pero ese permiso no existe.
- **V-2 y V-1:** 4 decimales en lugar de los de ADR-004, y rutas en español en lugar de en inglés (`CLAUDE.md` §8), por pedido explícito.

## 6. Qué no se pudo verificar

- **Nada contra PostgreSQL.** La migración 0014, los adaptadores y `sales.postgres.int.test.ts` no se ejecutaron nunca. Quedan sin probar: los CHECK, los triggers de anulación única y solo inserción, la FK circular entre `sale` y `quote`, `FOR UPDATE`, la lectura de `numeric` y la auditoría real. `drizzle-kit check` y `generate` sí pasan.
- **Concurrencia.** Dos ventas a la vez sobre el último ítem, o dos anulaciones simultáneas, dependen de los bloqueos del adaptador de inventario (que no existe) y de `FOR UPDATE` en la venta. El almacén en memoria no las simula.
- **Inventario y precio reales.** Sin el módulo de inventario ni `price_history` (F13), la aplicación responde 503 en todo lo que vende. El puerto puede no coincidir con lo que la sesión A construya: revisar `InventoryPort` contra ese módulo.
- **Fórmula de margen.** Sigue sin validar por el contador (P-5); los tests prueban la fórmula de `docs/decisiones-piloto.md`, no la ley.
- **Sesión real.** Los tests HTTP reemplazan la autenticación por un guard de prueba y el `PermissionService` por uno falso. No se probó con JWT ni con roles de la base.
- **Impresión en papel.** El HTML se probó como texto; nadie lo imprimió ni lo miró en un navegador.
- **Aislamiento entre organizaciones en la base.** Las FK de las tablas nuevas son simples (por `id`), no compuestas con `organization_id` como en el catálogo; el aislamiento depende de los filtros de las consultas.
- **Choque de numeración.** Si la sesión A también crea una migración 0014, la segunda en fusionarse renumera.
- **CI.** No se subió nada, así que no corrió ningún job.

## 7. Guía de lectura, de mayor a menor riesgo

| # | Qué leer | Por qué | Tiempo |
|---|---|---|---|
| 1 | `packages/db/migrations/0014_sales.sql`, sobre todo la parte escrita a mano al final | Nunca se ejecutó: un error aquí rompe el despliegue y no es reversible sin una migración nueva | 30 min |
| 2 | `internal/postgres/postgres-ports.ts` | Sin ejecutar; lee y escribe dinero y cantidades; usa `FOR UPDATE` | 30 min |
| 3 | `internal/sales.service.ts` (`complete`, `void`, `return`) y `ports.ts` (`InventoryPort`) | Orden de escritura dentro de la transacción y contrato con el inventario de la sesión A | 25 min |
| 4 | `internal/domain/sale.ts` y `margin.ts` | Regla de dinero: margen, frontera, interruptor, descuento | 20 min |
| 5 | `internal/http.ts`, `schemas.ts` y los dos controladores | Permisos por ruta, campos ocultos y validación de entrada | 20 min |
| 6 | `internal/domain/void-return.ts` | Jornada, devoluciones parciales y prorrateo del reembolso | 15 min |
| 7 | `docs/decisiones-piloto.md`, V-1 a V-18 | Decisiones que el dueño o el contador pueden revertir | 15 min |
| 8 | `internal/domain/print.ts` y `quotes.service.ts` | HTML escapado y sin costos; conversión de la cotización | 10 min |
| 9 | Tests (`domain`, `service`, `http`) y `scripts/mutations-ventas.mjs` | Ver qué protege cada regla | 20 min |

**Total estimado:** unas 3 horas.
