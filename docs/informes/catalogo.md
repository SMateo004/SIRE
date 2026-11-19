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

## Qué no se verificó o queda pendiente

- **Fuera del catálogo:** 3 tests de `packages/db` fallan por la migración 0017 (roles que
  acompañan al Vendedor): `schema.int.test.ts` (0003 y 0012) y `catalog-upgrade.int.test.ts`
  (0013). Esperan los roles de antes de 0017. No se tocaron: no son de este alcance.
- **Sin test de carrera** para dos ediciones simultáneas del mismo producto: el `FOR UPDATE` existe
  pero ningún test lo juzga.
- **Ventas no se probó de punta a punta** con un margen fijado por esta API: los tests comprueban
  las filas de `margin_policy` y el ajuste que ventas lee, no una venta.
- **Límites entre módulos (P-4):** el catálogo escribe tablas de ventas, configuración e inventario.
- **0018** falla en una base que ya tenga marcas o categorías repetidas con distinta mayúscula.
