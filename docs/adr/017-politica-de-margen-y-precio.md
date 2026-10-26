# ADR-017: Política de margen mínimo y aprobación de precios (F13)

- **Estado**: Aceptado (2026-10-26, HITO 1).
- **Relacionado**: `CLAUDE.md` §3; `PLAN_DE_TRABAJO.md` D-05, §3.4 y §3.5; `FLUJOS.md` F13; ADR-015

## Contexto

El dueño fija precio y margen **después** de conocer el costo de importación, con margen global, por tipo de producto o más personalizado (D-05). Hace falta (a) resolver qué margen mínimo aplica a cada producto y (b) impedir que se venda un producto que todavía no tiene un precio aprobado.

## Decisión

1. **`margin_policy`** (conceptual `politica_margen`): `level` (`PRODUCT` | `CATEGORY` | `GLOBAL`), `ref_id` (producto o categoría; nulo en GLOBAL), `min_margin` (`numeric(7,4)`, fracción del precio según la fórmula de ADR-015), `priority`.
   - **Resolución por especificidad:** gana el producto; si no tiene, su categoría; si no, el global.
   - Debe existir **exactamente un** GLOBAL activo por organización (invariante).
   - El motor es genérico, ordenado por prioridad, para poder añadir otro nivel (por ejemplo, marca) sin reescribirlo.
2. **Estado de precio del producto:** `price_status` = `PRICE_PENDING` | `SELLABLE`.
   - Un producto nace en `PRICE_PENDING`. Aparece en la búsqueda, pero la venta lo rechaza en el servidor, no solo en la UI.
3. **F13 como lote:** `price_batch` (`DRAFT` → `APPROVED`) con `price_batch_item` (producto, costo real, cargas, margen mínimo resuelto, precio sugerido, precio final).
   - Lo genera la confirmación de una compra; el dueño lo ajusta en masa o uno a uno y lo aprueba con `precio.editar`.
   - Al aprobar, cada producto pasa a `SELLABLE` y se escribe `price_history` (solo inserción).
4. **Re-importar no cambia el precio aprobado:** si el costo nuevo deja el margen bajo el mínimo, se genera un aviso. El umbral de desvío del costo promedio para alertar es configuración [SUPUESTO; pregunta abierta en `PLAN.md` §1].
5. **Precio único por organización** hasta que el dueño responda si hay precio por sucursal o mayorista/minorista. El modelo deja el lugar: `price_history` y `price_batch_item` podrán llevar `branch_id` o `price_list_id` en una migración aditiva.

## Alternativas descartadas

- **Margen mínimo solo en `product.min_margin`:** no cubre "por tipo de producto" sin duplicar el valor en cada producto.
- **Aprobar precios uno a uno, sin lote:** con decenas de productos por importación, el dueño no podría revisar el conjunto.
- **Precio sugerido aplicado automáticamente:** contradice D-05 (el dueño fija el precio).

## Consecuencias

- Hasta que el dueño aprueba el primer lote, el sistema tiene catálogo pero no vende. El piloto necesita ese lote aprobado.
- Si la categoría tiene subcategorías, falta decidir cuál manda (pregunta abierta).

## Verificación

- Unit: resolución producto > categoría > global, incluido el caso sin GLOBAL (rechazado).
- Integración: una venta de un producto `PRICE_PENDING` es rechazada aunque la UI la envíe.
- Integración: aprobar un lote crea `price_history` y pasa los productos a `SELLABLE`; re-importar a otro costo no cambia el precio.
