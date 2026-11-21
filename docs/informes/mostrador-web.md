# Informe: pantallas de mostrador y buscador

Rama `feat/mostrador-web` en `C:\w3`, creada desde `9cff48a` (`feat/inventario-integracion`). Fecha: 2026-11-21. Sin push.

El pedido era solo para `apps/web`. A la API le faltaban el buscador y los permisos en `/auth/me`, y el responsable eligió implementarlos también: entran en el primer commit.

## Guía de lectura por riesgo

Leer en este orden: primero lo que puede romper a otros o mostrar datos a quien no corresponde, al final lo que solo se verificó.

### 1. Riesgo alto: datos sensibles en el buscador nuevo (`GET /catalog/search` y equivalentes)

- **Qué es nuevo:** dos rutas GET con stock, ubicación y costo de cualquier producto de la organización. Piden `producto.ver`.
- **Costo:**
  - `realCost` y `margin` viajan solo con `producto.ver_costo` (vista `WITH_COST`).
  - Sin el permiso, la vista es `BASIC` y el esquema estricto no admite esos campos.
  - Además, el interceptor `@SensitiveFields` los quita si se escaparan, y el barrido dinámico de campos sensibles ya recorre las dos rutas con datos.
- **Ubicación y otras sucursales (MW-2):**
  - Ubicación completa donde el usuario tiene `stock.ver`.
  - En las demás sucursales, solo la cantidad, y solo con `stock.ver_otras_sucursales` en la sucursal activa. La ubicación de esas exige `stock.ver_ubicacion_otras`.
  - Esto adelanta IC-13 solo en el buscador.
- **Dónde leer:**
  - `apps/api/src/modules/catalog/internal/search.service.ts` (`visibleBranches`, `items`)
  - `search.controller.ts`
  - `catalog-search.int.test.ts`
- **Mutaciones que lo cubren:** S-01 (costo sin permiso), S-02 (ubicación ajena), S-03 (otras sucursales sin permiso), S-04 (costo de otra sucursal).

### 2. Riesgo alto: cambio de contrato en `/auth/me` y en el contrato del buscador

- **`/auth/me`:** suma `branches` y `permissions` (MW-5). Es aditivo: un cliente que no los lea no cambia. La web los usa solo para ordenar el menú y las pantallas; quien hace cumplir sigue siendo la API.
- **Contrato del buscador:** `packages/shared/src/catalog-search.ts` suma `match` (`EXACT` o `PARTIAL`) a cada resultado. Los equivalentes no lo llevan. `docs/api/buscador.openapi.json` se regeneró.
- **Mutación que lo cubre:** S-08 (permisos de sucursal evaluados sin la sucursal activa).

### 3. Riesgo alto: lectura de una regla del negocio (para decidir)

- **C-7, costo real en la compra:**
  - El pedido dijo «solo con `producto.ver_costo`».
  - `CLAUDE.md` §4 dice que `compra.registrar_costo` ve la vista previa del costo real de esa compra.
  - Se hizo lo pedido. Hoy, quien tiene `compra.registrar_costo` sin `producto.ver_costo` registra la compra a ciegas.
  - `CLAUDE.md` tiene precedencia sobre una instrucción puntual: hace falta que el dueño elija. Está en `docs/decisiones-piloto.md`.
- **MW-6, autorización de un ADMIN:**
  - La API solo acepta que autorice la propia sesión.
  - El vendedor sin `venta.bajo_margen` no puede cobrar: guarda la venta como cotización y un ADMIN la convierte desde su sesión, con motivo.
  - No hay PIN de admin en el mostrador: D-06 sigue pendiente.

### 4. Riesgo medio: reglas de la interfaz (permisos y margen)

- **Dónde viven:** `apps/web/src/counter/rules.ts` las concentra todas: qué pantallas ve cada uno, cuándo se muestra el costo, qué hacer con la respuesta de la venta, cuándo se ofrecen equivalentes, la vista previa del costo real y el margen en porcentaje.
- **Margen:** la web no calcula el margen. La alerta sale de la respuesta de la API (`belowMinimum`, 403 `BELOW_MARGIN_AUTHORIZATION_REQUIRED`, 422 `BELOW_MARGIN_REASON_REQUIRED`).
- **Vista previa del costo real:** usa `allocateExtraCosts` y `realUnitCosts` de `@sisrep/shared`, las mismas funciones que usa la API.
- **Mutaciones que lo cubren:** W-01 a W-19.

### 5. Riesgo medio: supuestos del buscador

- **MW-1, cursor:** es por desplazamiento dentro de las exactas. Las parciales van solo en la primera página.
- **MW-3, costo:** el costo es el promedio de la sucursal activa, y `margin` viaja nulo.
- **MW-4, código o texto:** si el texto tiene un dígito, primero se prueba como código. No se detecta el vehículo dentro del texto, y el filtro por vehículo existe en la API pero no tiene pantalla.
- **Facetas de atributos:** viajan vacías.

### 6. Riesgo bajo: E2E y datos de prueba

- **Datos que no carga la web:** el E2E prepara con SQL (`e2e/support/db.ts`) el margen mínimo global, el interruptor de la alerta, las equivalencias y 105 filas de stock, porque no hay pantallas para eso. Solo prepara datos: lo que se comprueba pasa por la web y la API.
- **Tiempo de CI:** el job de E2E tiene un tope de 15 minutos. El recorrido nuevo tarda cerca de 1 minuto en esta máquina, y la suite entera cerca de 5.

## Commits sobre `9cff48a`

| Hash | Qué |
|---|---|
| `cc2854b` | API: buscador, equivalentes, `match` en el contrato y permisos en `/auth/me` |
| `7733a87` | Web: búsqueda, venta rápida, cotización, compra, productos y stock por sucursal |
| `84bad77` | Web: precio de venta aprobado en la edición del producto (F13) |
| `e69388b` | E2E del mostrador contra la API real, con axe |
| (este) | Mutaciones S y W, tests nuevos (solo la propia sucursal; venta sin precio aprobado), supuestos MW-1 a MW-10 e informe |

## Qué hace cada pantalla

| Pantalla | Ruta | Permiso para verla | Teclado |
|---|---|---|---|
| Buscar repuestos | `/buscar` | `producto.ver` | El cuadro tiene el foco; Enter busca |
| Venta rápida | `/venta` | `producto.ver`, `venta.crear` y sucursal activa | Enter busca, Enter agrega, flechas, F9 cobra |
| Cotización | `/cotizacion` | `producto.ver`, `venta.crear` y sucursal activa | Igual que la venta; Imprimir abre el diálogo del navegador |
| Compra | `/compra` | `producto.ver`, `compra.crear`, `compra.registrar_costo`, `compra.confirmar` y sucursal activa | Enter busca y agrega |
| Productos | `/productos` | `producto.crear` o `producto.editar` | — |
| Stock por sucursal | `/stock` | `stock.ver` | «Cargar más» sigue el `nextCursor` de `GET /stock` |

## Verificación: regresión completa en serie (18:06–18:43)

| Paso | Resultado |
|---|---|
| Tipos (`pnpm typecheck`) | Sin errores |
| Lint | Sin errores |
| Formato (Prettier) | Sin diferencias |
| Unitarios de la web | 34 archivos, 327 tests: todos pasan |
| Unitarios de la API | 39 archivos, 383 tests: todos pasan |
| Integración de `packages/db` | 8 archivos, 76 tests: todos pasan |
| Integración de la API | 29 archivos, 269 tests: pasan todos menos 1 omitido (la medición, que pide `SISREP_PERF=1`) |
| E2E (Playwright contra la API compilada y una base nueva) | 17 specs, todos pasan (6,6 min). Incluye el recorrido nuevo `counter.spec.ts` |

Durante el desarrollo, la suite E2E falló una vez:

- **`back-button`:** lo rompió el menú nuevo de Inicio y se corrigió. Seguía comprobando lo mismo: que no haya códigos de recuperación a la vista.
- **`storage`:** devolvió un 500 en el enrolamiento mientras un test de integración arrancaba su contenedor en paralelo, sin ningún error en el log de la API. Solo, pasó dos veces.

## Mutaciones

Corrida de las mutaciones nuevas (`node scripts/mutations.mjs S-01 … W-19`, desde `apps/api`): **27 de 27 muertas**.

- **W-19 sobrevivió la primera vez.** Ningún test probaba que la venta rechazara un producto sin precio aprobado: los tests del selector pasan el valor explícito, y la venta usa el valor por defecto. Se agregó el test en `SaleScreen.test.tsx` y W-19 muere.
- **Las 96 mutaciones anteriores no se volvieron a correr.** Se comprobó que sus 123 anclajes, contadas las nuevas, siguen apareciendo exactamente una vez en el código, así que el código nuevo no deja ninguna sin aplicar.

| ID | Regla mutada | Test que la mata |
|---|---|---|
| S-01 | El costo viaja sin `producto.ver_costo` | costo solo con `producto.ver_costo` (int) |
| S-02 | La ubicación de otra sucursal se ve sin permiso | el vendedor ve la ubicación solo en su sucursal (int) |
| S-03 | Otras sucursales sin `stock.ver_otras_sucursales` | solo se ve la propia sucursal (int) |
| S-04 | El costo real no es el de la sucursal activa | costo de la sucursal activa (int) |
| S-05 | Parciales en todas las páginas | las parciales solo en la primera página (int) |
| S-06 | Equivalentes de un producto inexistente: 200 | 404 para el producto inexistente (int) |
| S-07 | Un código por prefijo cuenta como exacto | exacto arriba y prefijo como parcial (int) |
| S-08 | `/auth/me` sin la sucursal activa | permisos efectivos en `/auth/me` (int) |
| W-01 | Compra sin `compra.confirmar` | `rules.test.ts` |
| W-02 | Productos exige crear y editar | `rules.test.ts` |
| W-03 | El costo con `margen.ver` | `rules.test.ts` |
| W-04 | La tarjeta muestra el costo sin permiso | `SearchScreen.test.tsx` |
| W-05 | La compra muestra el costo real sin permiso | `PurchaseScreen.test.tsx` |
| W-06 | Sin `venta.bajo_margen` se pide el motivo | `rules.test.ts` |
| W-07 | Con `venta.bajo_margen` no se pide el motivo | `rules.test.ts` |
| W-08 | Venta bajo el mínimo sin alerta | `rules.test.ts` |
| W-09 | El motivo no viaja en la venta | `SaleScreen.test.tsx` |
| W-10 | Pantalla sin permiso con contenido | `PurchaseScreen.test.tsx` |
| W-11 | Vender sin sucursal activa | `CounterLayout.test.tsx` |
| W-12 | Margen mínimo sin `precio.editar` | `ProductScreen.test.tsx` |
| W-13 | Fijar el precio sin `precio.editar` | `ProductScreen.test.tsx` |
| W-14 | Enlace de edición sin `producto.editar` | `SearchScreen.test.tsx` |
| W-15 | Equivalentes aunque haya stock | `rules.test.ts` |
| W-16 | Equivalentes sin stock | `SearchScreen.test.tsx` |
| W-17 | Vista previa sin costos adicionales | `rules.test.ts` |
| W-18 | Margen en porcentaje mal escalado | `rules.test.ts` |
| W-19 | Venta con productos sin precio aprobado | `SaleScreen.test.tsx` |

## Qué no se verificó

- Sin push y sin CI: todo corrió en esta máquina (Windows, Docker Desktop, base de prueba con 540 s de arranque).
- El tiempo del buscador por HTTP con 5.000 o 50.000 productos (BUS-07) no se midió. El SQL sigue la forma medida en `docs/rendimiento-buscador.md`, pero suma permisos, precios y stock de la página.
- No se revisó la vista impresa en papel ni la del diálogo de impresión: el E2E solo comprueba que «Imprimir» llama a `window.print()`.
- El E2E corre con Chromium. No se probó en Edge ni en Firefox.
- C-7, MW-6 y los supuestos MW-1 a MW-10 esperan la confirmación del dueño.
