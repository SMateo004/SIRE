# Informe: importador por HTTP, reversión del lote, medición con 50.000 filas y rama integrada

Rama de trabajo `feat/importador-endpoints` en `C:\w6`, creada desde `9e46758`. Rama integrada `integracion/piloto` en `C:\w7`. Fecha: 2026-11-23. Sin push y sin `--no-verify`.

## Decisión del responsable (2026-11-23)

Para consolidar, se pidió: la línea de trabajo más solo lo que siga pendiente en las demás ramas, con merges (sin rebase) y la lista de lo que queda afuera, con su motivo.

## Guía de lectura por riesgo

El orden va de mayor a menor riesgo:
- primero, lo que escribe o anula stock y lo que cambia la historia de las ramas;
- después, permisos y contratos;
- al final, lo que no se verificó.

### 1. Riesgo alto: revertir un lote anula stock en el kardex

- **Ruta:** `POST /importaciones/:id/revertir` pide `importacion.revertir`, un permiso nuevo que solo tiene ADMIN (Q-6; migración 0023).
- **Qué hace:**
  - Anula cada `INITIAL_STOCK` del lote con su inverso (`CANCELLATION`), por el mismo `cancelMovement` del kardex.
  - Los productos del lote quedan `DISCONTINUED` y el lote, `REVERTED`, con quién, cuándo y por qué.
  - Nunca borra: el test comprueba que los movimientos solo aumentan.
- **Cuándo se rechaza:**
  - Si algún producto del lote tuvo otro movimiento (venta, ajuste, compra): 409 `IMPORT_REVERT_BLOCKED`, con los SKU.
  - Si el lote no está aplicado, o ya se revirtió.
- **Concurrencia (IMP-27):** el servicio toma antes el cerrojo de costo de los productos. Una venta a la vez que la reversión: una de las dos se rechaza y el saldo queda igual a la suma de los movimientos (test de carrera).
- **Lo que hay que revisar:**
  - Las marcas, categorías y ubicaciones creadas por el lote no se eliminan: otros productos pueden usarlas.
  - Un producto con precio aprobado después de importarlo se puede revertir igual, si no tuvo movimientos.
- **Dónde leer:**
  - `revert` en `apps/api/src/modules/catalog-import/internal/import-batch.service.ts`
  - `packages/db/migrations/0023_import_endpoints_revert.sql`
  - `import-http.int.test.ts`
- **Mutaciones que lo cubren:** IE-01 a IE-05. IE-05 (sin el cerrojo previo) sobrevive por diseño: el kardex toma el mismo cerrojo al anular, y lo único que cambia es el código del 409.

### 2. Riesgo alto: un error de escala que encontró la medición (corregido)

- **Qué pasaba:** con 50.000 filas, el borrador fallaba con `08P01`. Buscar los códigos existentes armaba un `IN (...)` con un parámetro por código (unos 100.000), y PostgreSQL admite 65.535 por consulta. La reversión tenía el mismo tope con los productos del lote.
- **Corrección:** cada lista viaja como un solo parámetro de arreglo (`= any($1::text[])`), con un test de los escapes. Está en `pg-array.ts` y en `9d5c639`.
- **Por qué importa:** ningún test con lotes chicos lo veía; solo la medición.

### 3. Riesgo alto: aplicar 50.000 filas tarda unos 44 minutos

- **Qué pasa:** la aplicación es una sola transacción que mantiene tomados los cerrojos de costo y de saldo de los productos que crea. Los productos son nuevos, así que el mostrador no debería chocar con ella. Pero ese tiempo:
  - ocupa una conexión todo ese rato;
  - pasa de largo cualquier tiempo de espera del navegador o de un proxy.
- **Lo que hay que decidir:** si el piloto va a cargar de a miles de filas o de una vez. Hay dos caminos:
  - escribir el stock inicial en bloque, con el mismo invariante (saldo = suma de movimientos);
  - aplicar en segundo plano y que la pantalla consulte el estado.
- **No se cambió**, porque no estaba pedido. Queda en el apartado 8 como no verificado: no se probó por HTTP con un archivo tan grande.

### 4. Riesgo alto: rama integrada con merges de otras ramas

`integracion/piloto` sale de la línea de trabajo:

`main` → `feat/inventario-ventas` → `feat/inventario-integracion` → `feat/mostrador-web` → `feat/configuracion-caja` → `feat/impuestos-caja-importador` → `feat/importador-endpoints`

Ya era una sola historia lineal con `main` incluida. Se le sumaron por merge (`--no-ff`, sin reescribir historia) estas ramas:

| Rama | Qué trae | Cómo entró |
|---|---|---|
| `fix/destino-comandos-recuperacion` | `unlock-user`, `reset-password` y `reset-mfa` muestran el destino y exigen `--confirm-host`; el runbook lo explica | Sin conflictos |
| `test/pending-reloj-inyectable` | El test de PENDING de más de 30 s usa el reloj inyectable | Sin conflictos |
| `docs/defectos-conocidos` | `docs/defectos-conocidos.md` (57P01) | Sin conflictos |
| `docs/decisiones-2026-11-16` | Decisiones 29 a 32 del importador | Sin conflictos |
| `deps/vencidos-0611` | Quita exclusiones y overrides vencidos de la regla de 14 días; `@fastify/deepmerge` pasa de 3.2.2 a 3.2.4 | Sin conflictos; `pnpm install --frozen-lockfile` aceptó el lockfile |

**Lo que queda afuera, con su motivo:** sus parches no aplican sobre la línea; en cada caso la línea ya tiene una versión posterior, o la rama es de diagnóstico o de respaldo.

| Rama | Por qué no entra |
|---|---|
| `fase-0/0b-4` | Entró a `main` por PR (squash): los archivos del hook son idénticos. Sus 7 commits sueltos son versiones anteriores |
| `feat/inventario-compras` | La anulación se trajo antes con el test ajustado (C-6); el tiempo de arranque configurable ya está |
| `feat/costo-promedio-prorrateo` | Primera versión de `costing.ts`, reemplazada |
| `feat/importador-validacion` | Primera validación del importador (`validate.ts`), reemplazada por `validate-rows.ts` |
| `diag/57p01` | Diagnóstico marcado «NO FUSIONAR» |
| `proto/dueno` | Notas del prototipo con el dueño |
| `docs/piloto-respuestas-dueno`, `docs/ruta-urgente` | Planes de 0B.6 y del cascarón, ya hechos. Sus documentos tienen versiones posteriores en la línea (25 de 28 commits chocan). Quedan como historia, sin fusionar |
| `fase-0/mfa-enroll-reauth` | Dos párrafos de un runbook que la línea reescribió (chocan) |
| `backup/*` | Respaldos de antes de un rebase |

- **Lo que hay que revisar:** la rama no se empujó, y `main` no cambió. Integrarla a `main` es una decisión aparte (PR).
- **Una nota de historial:** el usuario había pedido antes no fusionar; esta vez lo pidió explícitamente, y se hizo solo con merges.

### 5. Riesgo medio: subir un archivo crudo a la API

- **Cómo llega:** `POST /importaciones` recibe el archivo como cuerpo crudo (`text/csv`, xlsx o `application/octet-stream`). Lo lee un parser de Fastify con su propio tope de 20 MB, solo en esa ruta. En cualquier otra ruta, esos tipos dan 415.
- **Por qué así:** no se agregó una librería de multipart.
- **Lo que se comprueba:** más de 20 MB da 413; un archivo protegido o con otras columnas da 422 con su código; el mismo archivo otra vez, 409.
- **Sucursal:** sin `branchId`, la del lote es la central (Q-1).
- **Dónde leer:** `apps/api/src/app.ts` (`addContentTypeParser`, `isImportUploadRoute`) y `import.controller.ts`.
- **Mutación que lo cubre:** IE-07.

### 6. Riesgo medio: permisos y campos sensibles de las rutas nuevas

- **Permisos:**
  - Todo pide `importacion.ejecutar`, de organización.
  - Revertir pide `importacion.revertir`, y la tabla de rutas lo fija.
- **Total valorizado:** cantidad × costo, en el resumen. Viaja solo con `producto.ver_costo`.
  - Se renombró de `value` a `totalCost` para que el barrido dinámico de `cost*` y `margin*` (B6-14) lo vigile.
  - El barrido ahora siembra un lote y recorre `GET /importaciones/:id` e incidencias con un usuario sin costos.
- **Auditoría:** `import.uploaded`, `import.locations_accepted`, `import.applied` e `import.reverted`, sin costos.
- **Ubicaciones:** aceptarlas es un paso propio (`POST /importaciones/:id/ubicaciones`), que queda en el lote; aplicar exige que estén todas aceptadas.

### 7. Riesgo bajo: pantalla de importación

- **Qué tiene:**
  - Subir el archivo, con la sucursal (por defecto, la central).
  - El reporte por fila, con el nombre de la columna, filtro por severidad y páginas de 50.
  - Aceptar ubicaciones, marcas y categorías nuevas, y aplicar (deshabilitado mientras falten ubicaciones).
  - El historial, y revertir con motivo y confirmación (solo con `importacion.revertir`).
- **Plantilla:** se descarga desde `apps/web/public/plantilla-productos.xlsx`. Un test comprueba que es idéntica a la de `docs/plantillas`.
- **Dónde leer:** `apps/web/src/screens/import/ImportScreen.tsx` y `apps/web/src/api/imports.ts`.
- **Mutaciones que lo cubren:** W-26 y W-27.

### 8. Lo que no se verificó

- **Sin CI ni push.**
- **Sin E2E de la pantalla de importación:** está probada con tests de componentes y por HTTP, no con el navegador.
- **Una falla intermitente de E2E:** en la primera regresión de la rama integrada falló uno de 18 (`toBeVisible`); repetida, pasaron los 18.
- **La máquina estuvo al límite** (C: con 7 GB libres, unos 1,4 GB de RAM libre, Docker que se cae). Algunas corridas fallaron por arranque de contenedores y se repitieron.
- **La medición no tiene umbral:** se reporta lo que cuesta hoy.
- **Sin prueba de 50.000 filas por HTTP:** se midió llamando al servicio. Por la ruta, la aplicación excedería cualquier tiempo de espera razonable.

## Medición con 50.000 filas (IMP-17)

Se midió sobre la rama integrada (`87ebe38`), con PostgreSQL 17 en Docker en esta PC. Un archivo CSV de 50.000 filas (4,4 MB) con 40 marcas, 25 categorías y 200 ubicaciones, todo nuevo:

| Paso | Tiempo |
|---|---|
| Borrador (lectura, validación en seco y guardado de filas e incidencias) | **16,6 s** |
| Aplicación (una transacción: productos, códigos, ubicaciones y 50.000 movimientos de stock inicial) | **2.612,7 s (unos 44 min)** |

Al final, el saldo de la sucursal es igual a la suma de sus movimientos. La primera corrida completa que salió bien tardó 2.670 s en total, con el arranque incluido.

**Lectura:**
- El borrador está bien.
- La aplicación es lenta: unos 52 ms por fila. Va fila por fila por el mismo camino del kardex que una venta, con su cerrojo y su saldo.
- La PC estaba al límite (unos 1,4 GB de RAM libre), así que el número sirve como orden de magnitud, no como referencia.
- Ver el riesgo 3 de la guía.

## Commits

| Commit | Rama | Contenido |
|---|---|---|
| `cf984fe` | `feat/importador-endpoints` | Endpoints del importador, pantalla, reversión por ADMIN, medición, mutaciones IE y W-26, W-27 |
| `9d5c639` | `feat/importador-endpoints` | Corrección del tope de parámetros con 50.000 filas |
| `12eb31f` | `feat/importador-endpoints` | `totalCost` y el barrido de campos sensibles |
| `dbeed73` … `9cbcea3` | `integracion/piloto` | Merges de las cinco ramas pendientes |
| `b7dc311`, `87ebe38` | `integracion/piloto` | Merges de las correcciones de `feat/importador-endpoints` |
| (este) | `integracion/piloto` | Supuestos MW-17 y MW-18, e informe |

## Regresiones

1. **Integración en serie sobre `9e46758`** (paso 1, en `C:\w5`):
   - API: 33 archivos, 305 tests, 1 omitido (rendimiento).
   - `packages/db`: 76 de 76. En la primera pasada, cuatro archivos no arrancaron su contenedor a tiempo; repetidos solos, pasaron todos.
2. **Completa en serie sobre la rama integrada:**

   Sobre `87ebe38`, árbol limpio. Todo verde:

   | Paso | Resultado |
   |---|---|
   | Typecheck, lint, formato | Sin errores |
   | Web unitarios | 379 de 379 |
   | API unitarios | 417 de 417 |
   | `packages/db` | 76 de 76 |
   | API integración (en serie) | 315 pasan, 2 omitidos (la medición y otro test condicional) |
   | Build | OK |
   | E2E (Playwright) | 18 de 18 |

   La pasada anterior, sobre `b7dc311`, dio dos fallas:
   - El barrido de campos sensibles, que se corrigió en `12eb31f`.
   - Un E2E de 18. No se repitió.

## Mutaciones

Se corrieron las nuevas y las afectadas, no las 174 enteras:

| Mutaciones | Resultado |
|---|---|
| IE-01 a IE-07, W-26, W-27 | 8 de 9 muertas; IE-05 sobrevive por diseño |
| IM-12, IM-13 | Muertas (el anclaje sigue siendo único después de los cambios del servicio) |
| IM-08 | Anclaje actualizado a `totalCost`; muerta al repetirla sobre `87ebe38` |

El script queda con 174 mutaciones.
