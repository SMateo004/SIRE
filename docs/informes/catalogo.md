# Informe: API de alta y edición del catálogo (2026-11-19)

Rama `feat/inventario-ventas`, módulo `apps/api/src/modules/catalog`, migración 0018. Base:
`products.service.ts`, con lo que faltaba reincorporado desde `docs/rescate/catalog-A/`.

## Qué hay

| Ruta | Permiso | Qué hace |
|---|---|---|
| `POST /productos` | `producto.crear` (+ `precio.editar` si trae `minMargin`) | Alta con SKU informado o generado, códigos, marca, categoría, unidad, atributos, ubicación inicial por sucursal y margen mínimo |
| `PATCH /productos/:id` | `producto.editar` (+ `precio.editar` si trae `minMargin`) | Edición; códigos con `addCodes` y `removeCodes`; ubicación inicial en sucursales sin una |
| `GET /productos/:id` | `producto.ver` | Producto sin costos; `minMargin` solo con `margen.ver` |
| `POST /categorias`, `GET /categorias` | `categoria.gestionar`, `producto.ver` | Dos niveles; nombre único por nivel sin distinguir mayúsculas |
| `PUT /categorias/:id/margen-minimo` | `precio.editar` | Fija o quita el margen de la categoría |
| `POST /marcas`, `GET /marcas` | `marca.gestionar`, `producto.ver` | Nombre único sin distinguir mayúsculas |
| `GET /configuracion/margen` | `margen.ver` | Margen global e interruptor |
| `PUT /configuracion/margen-global` | `precio.editar` | Fija o quita el margen global |
| `PUT /configuracion/alerta-margen` | `configuracion.gestionar` | Interruptor que ventas lee (`sales.below_margin_requires_authorization`) |

Auditoría: `product.created`, `product.updated` (solo lo que cambió), `category.created`,
`brand.created`, `margin_policy.changed` y `setting.changed`. Supuestos P-1 a P-8 y V-20 en
`docs/decisiones-piloto.md`.

## Tests

- Unitarios de la API: 38 archivos, 371 tests en verde.
- Integración del catálogo (PostgreSQL real): `products.int.test.ts` (13) y
  `catalog-settings.int.test.ts` (6), en verde, junto con el barrido dinámico de campos sensibles.
- Los tests se escribieron y se commitearon antes del código restante (`394f152`).

## Mutaciones del catálogo

`node scripts/mutations.mjs C-M01 … C-M20` (desde `apps/api`):

| ID | Regla mutada | Esperado | Resultado | Tests que fallan | Primer test que falla |
|---|---|---|---|---|---|
| C-M01 | Alta con margen mínimo sin precio.editar | MUERTA | MUERTA | 1 | products.int.test.ts > alta y edición de productos margen mínimo del producto: pide precio.editar, se fija, cambia, se quita y se audita aparte |
| C-M02 | Edición del margen mínimo sin precio.editar | MUERTA | MUERTA | 1 | products.int.test.ts > alta y edición de productos margen mínimo del producto: pide precio.editar, se fija, cambia, se quita y se audita aparte |
| C-M03 | Otra ubicación en la misma sucursal se ignora en vez de rechazarse | MUERTA | MUERTA | 1 | products.int.test.ts > alta y edición de productos edición de ubicación: la misma no cambia nada, otra es reubicación (409), una sucursal nueva se agrega |
| C-M04 | La ubicación virtual de tránsito se asigna a un producto | MUERTA | MUERTA | 1 | products.int.test.ts > alta y edición de productos ubicación inicial: una por sucursal, normalizada, solo en sucursales activas de la organización |
| C-M05 | Dos ubicaciones para la misma sucursal pasan la validación | MUERTA | MUERTA | 1 | products.int.test.ts > alta y edición de productos ubicación inicial: una por sucursal, normalizada, solo en sucursales activas de la organización |
| C-M06 | Ubicación en una sucursal inactiva | MUERTA | MUERTA | 1 | products.int.test.ts > alta y edición de productos ubicación inicial: una por sucursal, normalizada, solo en sucursales activas de la organización |
| C-M07 | Quitar un código que el producto no tiene no es error | MUERTA | MUERTA | 1 | products.int.test.ts > alta y edición de productos códigos: se agregan y se quitan; quitar uno que no tiene es 422 y no deja cambios |
| C-M08 | Categoría de tercer nivel | MUERTA | MUERTA | 1 | catalog-settings.int.test.ts > categorías, marcas y margen mínimo categorías: dos niveles, nombre único por nivel, auditadas; el vendedor no crea |
| C-M09 | El interruptor se audita aunque no cambie | MUERTA | MUERTA | 1 | catalog-settings.int.test.ts > categorías, marcas y margen mínimo interruptor: pide configuracion.gestionar, guarda un booleano que ventas lee y se audita |
| C-M10 | Margen igual escrito distinto cuenta como cambio | MUERTA | MUERTA | 1 | products.int.test.ts > alta y edición de productos margen mínimo del producto: pide precio.editar, se fija, cambia, se quita y se audita aparte |
| C-M11 | La auditoría de la edición lleva todos los campos, también los que no cambiaron | MUERTA | MUERTA | 3 | products.int.test.ts > alta y edición de productos edición de ubicación: la misma no cambia nada, otra es reubicación (409), una sucursal nueva se agrega |
| C-M12 | Un atributo en null no se quita | MUERTA | MUERTA | 1 | products.int.test.ts > alta y edición de productos edición: cambia campos, combina atributos y audita solo lo cambiado |
| C-M13 | El atributo obligatorio de la categoría no se exige | MUERTA | MUERTA | 3 | attributes.test.ts > atributos del producto contra el catálogo (ADR-027 §6) el obligatorio de su categoría se exige; el de otra categoría, no |
| C-M14 | Todo atributo aplica a todas las categorías | MUERTA | MUERTA | 5 | attributes.test.ts > atributos del producto contra el catálogo (ADR-027 §6) booleano: true y false pasan; "true" no |
| C-M15 | El margen del producto viaja sin margen.ver | MUERTA | MUERTA | 3 | catalog-settings.int.test.ts > categorías, marcas y margen mínimo margen de categoría: pide precio.editar, se fija y se quita; solo lo ve quien tiene margen.ver |
| C-M16 | Un producto de otra organización se ve | MUERTA | MUERTA | 1 | products.int.test.ts > alta y edición de productos producto de otra organización: 404 al ver y al editar |
| C-M17 | 0018 sin el índice de marca sin distinguir mayúsculas | MUERTA | MUERTA | 1 | catalog-settings.int.test.ts > categorías, marcas y margen mínimo marcas: nombre único sin distinguir mayúsculas, auditadas; el vendedor las lista |
| C-M18 | El interruptor con producto.ver en vez de configuracion.gestionar | MUERTA | MUERTA | 1 | catalog-settings.int.test.ts > categorías, marcas y margen mínimo interruptor: pide configuracion.gestionar, guarda un booleano que ventas lee y se audita |
| C-M19 | Tasas: los decimales no se completan a 4 | MUERTA | MUERTA | 4 | rates.test.ts > sameRate 0.25 y 0.2500 son la misma tasa |
| C-M20 | Margen de categoría sin el chequeo de precio.editar del servicio | SOBREVIVE | SOBREVIVE | 0 | — |

19 muertas de 20.

C-M20 sobrevive por diseño: la ruta ya exige `precio.editar`, y el chequeo del servicio es una
segunda barrera.

## Cierre (2026-11-20)

| Pendiente del primer informe | Cómo quedó | Commit |
|---|---|---|
| 3 tests de `packages/db` fallaban por 0017 | Migraban hasta su punto de partida y aplicaban todas las siguientes: comprobaban el estado final de la cadena, que 0017 cambió a propósito. Se actualizaron al estado posterior a 0017; D-M1 a D-M5 mueren | `f149fe7` |
| El script de mutaciones salía con 1 por A-M12 | Comparaba SOBREVIVE con la etiqueta SOBREVIVE POR DISEÑO. Ahora solo es inesperada la que debía morir y no murió, o la que no se pudo aplicar o cargar. A-M13 pasa a esperar MUERTA | `83297d8` |
| Sin test de dos ediciones simultáneas | `products.race.int.test.ts`; C-M21 (sin cerrojo) muere | `39a8104` |
| Ventas no probada con un margen del catálogo | `catalog-sale.int.test.ts`, sin SQL de datos: precedencia producto > categoría > global e interruptor | `39a8104` |
| `organization-permission-branch-role.int.test.ts` fijaba el defecto anterior a 0017 | Prueba la regla de ADR-006 §4 con un rol hecho a mano; R-M6 muere | `c45bec0` |
| El meta-test de alcances pasó de 30 s | Tarda en proporción a las rutas; con las 11 del catálogo, 44 s. Tiempo propio de 120 s | `0a5681f` |
| ESLint fallaba con las copias de `docs/rescate` | Se quitaron: su contenido está en el módulo y en la historia (`9e5edf9`) | `e8057a3` |

**Verificación final, en esta máquina, en serie:** `packages/db` 76/76, API unitarios 371/371,
API integración 246/246, typecheck, lint y formato limpios. En paralelo, los tests de integración
fallan por tiempo al levantar 27 PostgreSQL a la vez en Docker Desktop: es la máquina, no el código.

## Queda pendiente

- **Límites entre módulos (P-4):** el catálogo escribe tablas de ventas, configuración e inventario.
- **0018** falla en una base que ya tenga marcas o categorías repetidas con distinta mayúscula.
- **P-8:** quien cambia el interruptor sin `margen.ver` no ve su valor; revisar con el dueño.
- **Corrida completa de mutaciones:** la última completa (71 de 74 muertas, las otras 3 por diseño
  o retiradas) es anterior a D-M1 a D-M5, C-M21 y R-M6, que se corrieron una por una y murieron.
- **CI:** nada se subió; no corrió ningún job.
