# Flujos de operación: auditoría y propuesta (rama `flujos/operacion`)

Revisé el código de la rama (que sale de `ui/mostrador`) como ADMIN y como VENDEDOR, sin cambiar nada. El VENDEDOR es el de la demo: rol Vendedor más «Consulta de catálogo» y «Clientes». Ve el menú Buscar, Venta, Cotización y Stock. ADMIN tiene todos los permisos.

## 1. Auditoría

| Flujo | Qué pide la pantalla | Qué guarda la API | Qué falta | ¿Se entiende el paso siguiente? |
|---|---|---|---|---|
| **Alta de producto** (solo ADMIN) | Solo el nombre es obligatorio. Lo demás es opcional: SKU, marca, categoría, códigos, una ubicación por sucursal y margen propio | `product` en `PRICE_PENDING`, sus códigos, la ubicación por sucursal y la auditoría `product.created` | Precio, stock inicial y costo. La ubicación puede quedar vacía | **No.** Solo dice «Producto creado: SKU». Debajo aparece el formulario de precio, pero nada explica que sin precio no se vende y que sin compra no hay stock |
| **Edición de producto** (solo ADMIN) | Nombre, marca, categoría, estado, códigos, ubicaciones que falten y motivo | Auditoría `product.updated` con antes y después | Cambiar una ubicación ya asignada: da 409 y no hay pantalla ni endpoint de reubicación. Un producto discontinuado solo se encuentra por código. La ficha no muestra si tiene precio | **Parcial** |
| **Búsqueda** (los dos) | Un cuadro de texto. Desde esta rama busca mientras se escribe | Nada, solo lee | Filtros de marca, categoría y atributos (la API ya calcula las facetas). El VENDEDOR no ve costo, como corresponde | **Parcial.** Dice «Precio pendiente: no se puede vender», pero no a quién pedirlo |
| **Ingreso por compra** (solo ADMIN) | Proveedor opcional, y por línea: producto, cantidad, costo y ubicación. Costos adicionales con reparto. Solo para la sucursal activa | `purchase` confirmada, sus líneas y costos, el movimiento `PURCHASE_ENTRY` con costo real y la auditoría | No se puede crear un producto desde la compra. El menú no revisa `compra.recepcionar`, pero la API sí lo exige | **No.** Termina en «Compra registrada» sin avisar que esos productos siguen sin precio |
| **Importación** (solo ADMIN) | Archivo de la plantilla y sucursal del stock inicial. Después, aceptar ubicaciones, marcas y categorías nuevas y aplicar | Productos en `PRICE_PENDING`, movimientos `INITIAL_STOCK` con costo y una auditoría por lote | Columna de precio: todo queda sin precio y se aprueba uno por uno | **No.** Ver §2.4 |
| **Stock por sucursal** (los dos; VENDEDOR solo en sus sucursales) | Desde esta rama: texto, sucursal, ubicación, solo con stock y orden por columna | Nada, solo lee | Ajustes de stock y kardex: la API los tiene, la web no | **Parcial.** Se lee bien, pero no hay acción posible desde la fila |
| **Precio aprobado** (ADMIN, `precio.editar`) | Precio y motivo, dentro de Productos | `price_history` con quién aprobó, estado `SELLABLE` y auditoría | Costo real, margen resultante, mínimo que aplica y precio sugerido. Tampoco hay una lista de productos sin precio ni aprobación por lote (F13) | **Parcial.** El VENDEDOR solo ve el precio |

## 2. Lo que pediste revisar: coherencia

### 2.1 Configuración y márgenes

- Configuración tiene «Margen mínimo global» y «Margen mínimo por categoría». El margen propio del producto está en otra pantalla (Productos). Ninguna de las tres dice cuál gana.
  - La regla es: producto, después categoría, después global.
- No se explica qué es el margen. Debería ser algo como: «de cada 100 Bs de precio, cuánto queda después de impuestos y costo».
  - Tampoco hay un ejemplo con números, ni dice que los impuestos (IVA + IT) se descuentan antes.
- «Venta bajo el margen» es un interruptor sin contexto. No dice qué margen compara.
- «Tipo de cambio» dice que nada lo usa todavía. Es correcto, pero confunde verlo junto a lo que sí se usa.

### 2.2 Dónde se edita cada dato hoy

| Dato | Dónde se edita | Problema |
|---|---|---|
| Nombre, marca, categoría, códigos | Productos | — |
| Precio de venta | Productos, abajo, con `precio.editar` | No se ve el costo ni el margen al decidir |
| Margen mínimo del producto | Productos, con `precio.editar` y `margen.ver` | Separado del global y del de categoría |
| Margen global y por categoría | Configuración | No muestra a qué productos afecta |
| Ubicación (primera vez) | Productos, o al comprar o importar | — |
| Ubicación (cambiarla) | **En ningún lado** | La regla D-07 pide una reubicación con motivo y `stock.reubicar`. No existe ni en la API ni en la web |
| Stock | Compra, importación o ajuste (este último solo por API) | No hay pantalla de ajuste |
| Costo | Compra, importación o ajuste | Correcto: el costo nunca se edita directo |

### 2.3 Producto nuevo: muestra muy poco

La ficha de un producto recién creado tiene nombre, SKU y, desde esta rama, fecha y creador. Falta:

- en qué estado está (sin precio, sin stock, sin ubicación en tal sucursal);
- qué falta hacer para poder venderlo.

### 2.4 Importación: «lotes»

- La pantalla llama «lote» a cada archivo subido, pero no lo dice en ningún lado.
- No queda claro que subir no carga nada: primero valida, y solo «Aplicar lote» carga.
- El formulario «Revertir un lote aplicado» **se muestra aunque no haya ningún lote aplicado**. Por eso pide revertir sin que haya nada que revertir.
- La tabla «Lotes anteriores» está debajo del formulario de subida. Su estado («Borrador», «Aplicado»…) no dice qué hacer con cada uno.

## 3. Propuesta A: alta de producto en un solo paso (aprobada y construida: ver §8)

**Pantalla.** Productos → «Nuevo producto», en una sola página y en este orden:

1. **Datos:** nombre (obligatorio), SKU, marca, categoría y códigos, como hoy.
2. **Dónde está.** Por sucursal, se elige una zona existente de una lista, o se escribe una nueva. Si se carga stock inicial, la zona es obligatoria.
3. **Stock inicial (opcional).** Sucursal, cantidad y costo unitario en Bs. Si hay cantidad, el costo es obligatorio, como en la importación (regla de §3 de CLAUDE.md).
4. **Precio de venta (opcional).** Al escribirlo se ven el costo real, el margen resultante y el mínimo que aplica, calculados por el servicio de precios en el servidor. Si queda bajo el mínimo, avisa.
5. «Crear producto». El resultado muestra la ficha con su estado: «Vendible en SC1: 5 u. en A-3-2, Bs 156,25», o lo que falte.

**API.** `POST /productos` acepta además `price` e `initialStock: [{ branchId, quantity, unitCost }]`, todo opcional. Todo ocurre en **una transacción**: el producto, `price_history` con estado `SELLABLE` y el movimiento `INITIAL_STOCK` en el kardex. Si una parte falla, no queda nada.

**Permisos.** Son los que ya existen; no se crea ninguno.

| Parte | Permiso |
|---|---|
| Producto | `producto.crear` |
| Precio | `precio.editar` |
| Stock inicial | `stock.ajustar` en esa sucursal |
| Costo | `compra.registrar_costo` |

- Si falta un permiso, la pantalla oculta esa sección. Si igual llega en el pedido, la API responde 403 y no crea nada.
- El dueño aprobó `stock.ajustar` para el stock inicial.

**Qué hay que construir.**

- `setPriceIn(tx)`: hoy `PricingService.setPrice` abre su propia transacción.
- Un endpoint de solo lectura que liste las zonas de una sucursal, porque hoy no existe.
- La vista previa del margen, en el servicio de precios.
- La demo ya hace producto y stock inicial en una transacción (`seed-demo-core.ts:301-327`).

## 4. Otras propuestas de coherencia

Estado al 2026-12-02: la 3 está construida, y la 2 y la 4 en parte (§8). Las demás siguen sin construir.

1. **Ficha del producto con «Qué le falta».** Una lista de casillas con enlace a la acción: precio, ubicación por sucursal, stock. Responde a §2.3.
2. **Márgenes en un solo lugar.**
   - Una sección «Márgenes» con los tres niveles y la regla «producto > categoría > global» escrita.
   - Un ejemplo calculado con el costo y los impuestos vigentes.
   - Por cada categoría, cuántos productos tiene.
   - En Productos, junto al margen propio: «Si lo dejas vacío, aplica 25 % (categoría Filtros)».
3. **Reubicación.** `POST /stock/reubicaciones` con motivo y `stock.reubicar`, y un botón «Cambiar zona» en Productos y en la fila de Stock. Es la regla D-07, que hoy no tiene implementación.
4. **Importación más clara.**
   - Título «Importar productos (cada archivo es un lote)».
   - Pasos numerados: 1 Subir y validar, 2 Revisar, 3 Aplicar.
   - «Revertir» solo aparece si hay lotes aplicados, y como botón en la fila del lote, no como un formulario aparte.
   - Al aplicar: «Quedaron N productos sin precio: aprobarlos».
5. **Productos sin precio.** Una lista con costo real, precio sugerido y aprobación de varios a la vez. Es F13, `lote_precio`.
6. **Después de una compra:** «3 productos de esta compra no tienen precio: aprobarlos».

## 5. Lo hecho en esta rama sin esperar OK

| Commit | Bloque |
|---|---|
| `15224c9` | Fecha de alta y creador en la ficha y en la búsqueda. Columna `created_by` con migración 0028 (era 0027; se renumeró en `1fee542`), que completa los productos viejos desde la auditoría y los lotes importados; si no hay registro, se ve «sin registro de quién» |
| `ab1a977` | Sugerencias al escribir, desde 2 letras y tras 250 ms, en Búsqueda y en Productos. Venta, cotización y compra no cambian: allí Enter sigue igual |
| `b21d74f` | Arreglo de `15224c9`: el contrato publicado del buscador (`docs/api/buscador.openapi.json`) no tenía los campos nuevos |
| `3c1d2b0` | Filtros de Stock en el servidor: texto en nombre o código, sucursal, ubicación por prefijo, solo con stock y orden por columna. El cursor lleva el orden y los filtros, así que reusarlo con otra consulta da 422 y la pantalla vuelve a la primera página |

Cada bloque tiene tests que fallaban antes del cambio. En Stock: 11 unitarios del cursor, 8 de integración contra PostgreSQL y 5 de la pantalla.

## 6. Verificado

- Typecheck, lint, formato y gitleaks (`pnpm check:secrets`, sin hallazgos) en todo el repo.
- Unitarios:
  - web: 421;
  - API: 465;
  - `packages/db`: 6.
- Integración contra la PostgreSQL local, con una base temporal por archivo:
  - inventario, catálogo, importación, precios y compras: 120 pasan y 2 se saltan;
  - `packages/db`: 76, que incluyen la migración 0028.
- E2E completo (`scripts/e2e-local.mjs`): 19 pasan y 2 se saltan. Los saltados son `single-origin.spec.ts`, por su propia condición, igual que antes.
- `demo:ensayo` en `sisrep_demo_ui`, puerto 8091: el guion completo pasa. No se tocó `sisrep_demo`.

## 7. Sin verificar

- CI (GitHub Actions) no corrió. No se hizo push.
- `import-apply-job.int.test.ts` falló una vez al preparar el archivo, mientras el E2E corría en paralelo. Solo pasó 7 de 7, y después pasó en la corrida completa. Parece carga de la máquina, pero no lo confirmé.
- El relleno de `created_by` de la migración 0028 solo se probó con datos de test. No corrió contra una base con datos reales viejos.
- Rendimiento de los filtros de Stock: medido en la segunda ronda (§8.2).
- El selector de sucursal de Stock lista solo las sucursales del usuario. Si alguien ve otras sucursales con `stock.ver_otras_sucursales`, no puede filtrar por ellas: elige «Todas».
- Las sugerencias al escribir no se probaron con la latencia de una red real. Los 250 y 300 ms son [SUPUESTO].
- No hay capturas nuevas de Stock ni de Productos.

## 8. Segunda ronda (aprobada el 2026-12-02)

| Commit | Bloque |
|---|---|
| `1fee542` | La migración del creador pasa de 0027 a 0028: `ops/respaldos` ya usa 0027 (`0027_catalog_names_icu`). Se probó en una base temporal con las dos: las 29 migraciones aplican en orden |
| `bd76bf7` | Alta de producto en un paso: producto, precio aprobado y stock inicial en una transacción. Ubicación elegida de una lista de zonas y vista previa del margen calculada por la API |
| `0e6155b` | Reubicación (D-07): `POST /stock/reubicaciones` con `stock.reubicar` en la sucursal y motivo, migración 0029 (`RELOCATION`), auditoría `stock.relocated` y «Cambiar zona» en la ficha |
| `7e68b4f` | «Revertir un lote» solo si hay lotes aplicados. Guía de los tres niveles de margen en Configuración |
| `e62e48b` | Medición de los filtros de Stock con 5.000 y 50.000 productos |

### 8.1 Cómo quedó cada pedido

- **Alta en un paso.**
  - Si una parte falla, no queda nada: ni producto, ni precio, ni ubicación, ni movimiento, ni auditoría. Un test lo prueba haciendo fallar el stock después del precio, y otro con un SKU repetido.
  - Cada parte se revisa antes de abrir la transacción: precio con `precio.editar`, stock inicial con `stock.ajustar` en la sucursal y costo con `compra.registrar_costo`.
  - La vista previa usa la fórmula de la venta: con costo 100 y precio 156,25, da 20 %.
- **Reubicación.**
  - Con stock, deja dos movimientos `RELOCATION` al costo promedio: salida de la zona vieja y entrada en la nueva. El saldo de la sucursal y el promedio no cambian.
  - Sin stock, solo cambia la zona: no hay movimientos de cantidad 0.
  - Un lote importado cuyo producto se reubicó ya no se puede revertir. Es la regla que ya existía: «si se movió, no se revierte».
- **Importación.** Con lotes solo en borrador, «Revertir» no aparece. Después de revertir el último lote aplicado, el formulario sigue a la vista para que se lea el resultado.
- **Márgenes.** Configuración explica qué es el margen, los tres niveles, cuál manda y un ejemplo. Productos explica qué pasa si el margen propio queda vacío.

### 8.2 Filtros de Stock: mediciones

Mido con `stock-performance.int.test.ts`, contra la PostgreSQL local de esta PC (Windows):

- Cada consulta se pide 200 veces, 4 a la vez.
- La central tiene todos los productos y SC1 uno de cada cinco, con stock y costo.
- Cada producto tiene en el nombre las palabras «repuesto» y «motor».

Valores en p95, en milisegundos.

| Consulta | 5.000 | 50.000 |
|---|---|---|
| Un producto, una sucursal o todas | 10 | 11 |
| Sin filtros, primera página (100 filas) | 44 | 348 |
| Sin filtros, una sucursal | 38 | 245 |
| Texto que está en todos («motor») | 46 | 379 |
| Texto con número («repuesto 4711») | 27 | 60 |
| Parte de un código («perf-47») | 28 | 67 |
| Texto sin resultados | 24 | 46 |
| Ubicación por prefijo, una sucursal | 35 | 28 |
| Solo con stock | 139 | 302 |
| Orden por cantidad, descendente | 76 | 304 |
| Orden por SKU | 46 | 226 |
| Combinado (texto, sucursal, con stock, orden por cantidad) | 22 | 121 |
| Segunda página, orden por cantidad | 99 | **545** |
| Segunda página, texto «motor» | 50 | 239 |

**Conclusión.**

- Con 5.000 productos todo queda por debajo de 140 ms.
- Con 50.000, los filtros que acotan (código, texto con número, ubicación) quedan por debajo de 70 ms.
- Lo que recorre todo el inventario pasa de 300 ms: sin filtros, «solo con stock», orden por cantidad y una palabra que está en todos. La segunda página ordenada por cantidad llega a 545 ms.
- **No es una regresión de esta rama.** Lo comprobé midiendo la versión anterior (`ab1a977`) con 50.000 productos: sin filtros, p95 de 333 ms; con una sucursal, 241 ms. Es lo mismo que ahora.
- La causa es que para ordenar hay que calcular el saldo de todas las filas, que salen de una subconsulta por fila sobre `stock_balance`, y ordenarlas antes de cortar 100.
- Arreglarlo necesita índices o un saldo por producto y sucursal ya sumado. No lo hice porque se pidió medir. Lo dejo como propuesta.

### 8.3 Verificado

- Typecheck, lint, formato y gitleaks (sin hallazgos) en todo el repo.
- Unitarios: web 428 y API 465.
- Integración contra la PostgreSQL local, sin Docker:
  - la suite completa de la API: 370 pasan y 2 se saltan;
  - `packages/db`: 76, que incluyen la migración 0029.
- Tests que fallaban antes del cambio y pasan después:
  - alta en un paso: 5 de 9 en la API y 3 en la web;
  - reubicación: 5 de 6 en la API y 2 en la web;
  - importación y márgenes: 2 en la web;
  - Stock (primera ronda): 11 unitarios del cursor, 8 de integración y 5 de la pantalla.
- E2E completo (`scripts/e2e-local.mjs`): 19 pasan y 2 se saltan (`single-origin.spec.ts`, por su propia condición).
- `demo:ensayo` en `sisrep_demo_ui`, puerto 8091: el guion pasa. No se tocó `sisrep_demo`.
- Las migraciones de esta rama junto con la 0027 de `ops/respaldos` aplican en orden. Lo probé en una base temporal, que después se borró.

### 8.4 Sin verificar

- CI (GitHub Actions) no corrió. No se hizo push.
- La fusión real con `ops/respaldos`. Al fusionar:
  - `_journal.json` va a tener conflicto, porque las dos ramas agregan entradas;
  - el `prevId` de `0028_snapshot.json` tiene que apuntar al `id` de `0027_snapshot.json`, y conviene correr `pnpm --filter @sisrep/db db:generate`, que debe decir que no hay cambios.
- El índice ICU de la 0027 de `ops/respaldos` no está en el snapshot de esta rama. Solo probé que las migraciones aplican, no que drizzle-kit quede sin diferencias después de fusionar.
- La reubicación no tiene botón en la fila de Stock, solo en la ficha del producto. Tampoco hay pantalla de kardex para ver los movimientos `RELOCATION`; se ven por `GET /productos/:id/kardex`.
- `stock.ajustar` y `stock.reubicar` son permisos por sucursal. La pantalla ofrece las secciones si el usuario tiene el permiso en alguna sucursal; la API rechaza las sucursales donde no lo tiene, con 404.
- La vista previa del margen usa el primer costo escrito, si hay stock en varias sucursales con costos distintos. Cada sucursal guarda su propio costo.
- Las mediciones son de esta PC, no del servidor de producción. Las de 50.000 productos de lo que recorre todo el inventario pasan de 300 ms (§8.2).
- No hay capturas nuevas de Productos, Configuración ni Importación.
