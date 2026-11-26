# PR: piloto — inventario, ventas, catálogo, mostrador, configuración, caja e importador

Rama `pr/piloto`, sobre `main` (`61ba5de`). Historia lineal: un commit por paso de `integracion/piloto`, en el mismo orden.
- Cada commit lleva exactamente el árbol de ese paso, y su trailer `Commit-original` dice de cuál viene. Los informes de `docs/informes/` citan esos hashes originales, que siguen en `integracion/piloto`.
- Las integraciones de otras ramas son un commit cada una («integra …»), con la lista de lo que trajeron.
- El commit «wip» del catálogo (no compilaba solo) está plegado en el siguiente.

El árbol final es idéntico al de la punta de `integracion/piloto`; el script de armado (`docs/informes/pr-piloto-armado.py`) lo comprueba y se niega si no lo es.

## Qué trae

| Área | Qué | Informe |
|---|---|---|
| Inventario y compras | Kardex inmutable, saldo que escribe solo un trigger, ubicación única por sucursal, compras con costos adicionales prorrateados y costo promedio ponderado | `inventario-compras.md` |
| Ventas | Venta, anulación y devolución contra el kardex real, alerta de margen, cotizaciones, precio aprobado (F13) | `ventas.md` |
| Catálogo | Productos, códigos, márgenes por producto y categoría, categorías y marcas | `catalogo.md` |
| Integración del inventario | Anular una entrada recalcula el promedio, `GET /stock` paginado | `integracion.md` |
| Mostrador web | Búsqueda, venta, cotización, compra, productos y stock; E2E con axe | `mostrador-web.md` |
| Configuración y caja | Impuestos, margen y tipo de cambio configurables; caja del día | `configuracion-caja.md` |
| Impuestos versionados y cierre de caja | IVA e IT con vigencia (`tax_rule`), cierre de caja inmutable | `impuestos-caja-importador.md` |
| Importador | Plantilla, validación en seco, lote, aplicación por bloques en segundo plano, reversión en segundo plano, pantalla | `importador-endpoints-integracion.md`, `importador-bloques.md`, `importador-segundo-plano.md`, `reversion-y-pr.md` |
| Arranque | README para verlo con `docker compose`, el seed y los usuarios de demostración | `README.md` |

Migraciones nuevas: **0014 a 0025**. Ninguna cambia una migración que ya esté en `main`.

## Guía de lectura por riesgo

El orden va de mayor a menor riesgo. Cada punto dice qué leer y dónde está el detalle.

### 1. Riesgo alto: dinero y stock en la base

- **Qué leer:**
  - `packages/db/migrations/0014_*` a `0025_*`, sobre todo lo escrito a mano: triggers, `CHECK`, privilegios.
  - `StockService` (`apps/api/src/modules/inventory/internal/stock.service.ts`): el kardex, el cerrojo de costo y el saldo.
- **Por qué:** el saldo es la suma de movimientos y lo escribe solo un trigger. Los movimientos son inmutables. Un error aquí no se arregla sin una migración nueva.
- **Detalle:** `inventario-compras.md` §1 e `integracion.md` §2.

### 2. Riesgo alto: el precio y el margen de cada venta

- **Qué leer:**
  - `pricing.service.ts`;
  - el dominio de la venta (`sales/internal/domain`);
  - `tax_rule` versionado.
- **Por qué:** cada línea de venta congela su costo, sus cargas y su margen.
- **Pendiente:** la fórmula del margen es la lectura A de D-04 y la confirma el contador (`CLAUDE.md` §3).
- **Detalle:** `ventas.md` §7, `configuracion-caja.md` §2 e `impuestos-caja-importador.md` §4.

### 3. Riesgo alto: el importador escribe productos y stock inicial

- **Qué leer:** `import-batch.service.ts` (`prepareApply`, `apply`, `prepareRevert`, `revert`) y `recordInitialStock` en el kardex.
- **Lo que garantiza:**
  - Aplicar y revertir son una sola transacción cada uno, todo o nada.
  - Las dos corren en segundo plano: responden 202, y el estado y el progreso se consultan.
  - Revertir no borra nada: anula cada stock inicial con su inverso.
- **Detalle:** `importador-bloques.md` §1 a §3, `importador-segundo-plano.md` §1 y `reversion-y-pr.md` §1.

### 4. Riesgo alto: datos sensibles y permisos

- **Qué leer:** el buscador (`GET /catalog/search`), `/auth/me`, las rutas del importador y la tabla de rutas (`route-table.test.ts`).
- **Por qué:** costos y márgenes viajan solo con `producto.ver_costo` o `margen.ver`. El barrido dinámico B6-14 recorre cada ruta GET con un empleado.
- **Detalle:** `mostrador-web.md` §1 y §2 e `importador-endpoints-integracion.md` §6.

### 5. Riesgo alto: cierre de caja

- **Qué leer:** el cierre de caja, que es inmutable y reemplazable solo con un cierre nuevo.
- **Detalle:** `impuestos-caja-importador.md` §3.

### 6. Riesgo medio: los trabajos en segundo plano suponen una sola instancia de la API

- **Por qué:** un trabajo en curso que no corre en este proceso se da por interrumpido. Con varias instancias, una cortaría el trabajo de otra. El piloto corre con una.
- **Detalle:** `importador-segundo-plano.md` §1.

### 7. Riesgo medio: pantallas

- **Qué leer:** mostrador, configuración (la carrera de carga corregida) e importación (progreso de aplicar y revertir).
- **Detalle:** `mostrador-web.md` §4, `configuracion-caja.md` §4 y `reversion-y-pr.md` §2.

### 8. Riesgo bajo: pruebas, scripts y documentos

`mutations.mjs`, el README de arranque y los informes.

## Verificación sobre el árbol final

Regresión completa en serie sobre `ec6981e`, el último árbol con cambios de código. Lo que vino después son solo documentos:

| Paso | Resultado |
|---|---|
| typecheck, lint y formato | Sin errores |
| Unitarios web | 383 de 383 |
| Unitarios API | 418 de 418 |
| Integración de la base | 76 de 76 |
| Integración API | 334 pasan; las 2 mediciones se saltan |
| Build | Sin errores |
| E2E | 19 de 19 |

Mutaciones: las 210 del script. Dan 206 muertas, 3 que sobreviven por diseño (C-M20, CC-06 e IE-05) y 1 retirada (B-M12). Ninguna sobrevive sin estar prevista. El detalle, con C-M15 repetida sola, está en `reversion-y-pr.md`.

## Lo que no se verificó

- **El CI de GitHub no corrió sobre esta rama:** no se hizo push.
- **La medición de 50.000 filas con la reversión en segundo plano no se repitió.** La medición anterior, con la reversión síncrona, dio 413,2 s; el código que anula es el mismo.
- **La compatibilidad de vehículos sigue sin confirmar con el dueño** (`CLAUDE.md` §2).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
