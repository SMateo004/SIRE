# Oleada 5b: rendimiento, mutación, formato y regresión (2026-12-06)

Rama `mvp/completo`. Sin push, sin Docker, sin tocar bases ajenas. Un solo worker.

## 1. Rendimiento (50.000 productos, PG16)

- **Causa medida:** el commit anterior a los atributos configurables (`5b09f23`) ya tenía búsqueda de texto de 590–646 ms y stock de 525–788 ms p95. Los atributos no fueron la causa: lo fueron la forma de las consultas y un error de la medición (el perfilador de SQL envolvía cada conexión varias veces, así que **las cifras de la Oleada 5 estaban infladas**).
- **Corregido:** lista de stock (elige la página y recién después calcula el saldo; índices `product(organization_id, name, id)` y trigrama sobre `product_code.normalized_code`, migración 0032); búsqueda (parciales con `not (name_tsv @@ …)`, números antes que `<%`); contrato `facets=include|none|only`: la pantalla pide resultados y luego facetas. Se mantienen las decisiones del dueño (parciales siempre visibles, facetas solo sobre exactos).
- **La prueba de rendimiento ahora falla** si búsqueda, facetas o stock pasan de 300 ms de p95.
- **No cumplido:** «búsqueda con faceta de atributo» con palabras de 1–2 dígitos: p95 319–328 ms, así que esa prueba falla a propósito. Una sola palabra con una errata que coincide con las 50.000 filas cuesta ~400 ms.
- **PG17 no se midió** (las contraseñas del clúster se perdieron; habría que usar `pg_hba` en confianza).

## 2. Mutación

| Zona | Mutantes | Sobrevivientes |
|---|---|---|
| purchase.service | 11 | 7 |
| pricing.service | 10 | 4 |
| cash-close.service | 29 | 6 |
| sales.service | 56 | 32 → **5** con `sales.service.test.ts` (reglas de ventana de anulación y de ubicación) |
| stock.service | 145 | 65 |
| transfer.service | 149 | 33 |
| users-admin.service | 96 | 22 |
| Web (dinero) | 83 sobrevivientes antes | **67** después |

Web: alta guiada 34→28, compra 10→4, precio 9→6, anulación/devolución 10→9; caja (10), venta (6), líneas (3) y costeo (1) no cambiaron.

Los sobrevivientes de stock, transfer, users-admin, purchase, pricing y cash **no se repitieron contra el resto de las pruebas** (como pasó con sales, donde un test unitario mató 27 de 32): son un máximo, no el número real. La web restante son banderas `mounted`, valores iniciales, `nextKey`, `maxLength` ±1 y esperas; sin clasificar uno por uno.

## 3. Formato

`format:check` pasa. Se formatearon solo los archivos que lo necesitaban, en un commit aparte (`98ff4b7`). Hallazgo: con `core.autocrlf=true` las copias de trabajo en CRLF las marca Prettier. La prueba de contraseña ya no depende del puntaje de zxcvbn (puntuador inyectable). **Siguen otras pruebas que dependen de zxcvbn.**

## 4. Regresión final (serial)

Tipos, lint, `check:lint-ignores`, formato, integración API (523 + 2 omitidas, entre ellas la de rendimiento), integración `packages/db`, `test:scripts`, E2E completo (27 + 2 omitidas), single-origin (28 + 1 omitida) y `demo:ensayo`: **todos en verde**.
Hubo dos fallos: (a) `zz-restart` corría en single-origin buscando la API de desarrollo en el puerto 3099: ahora se omite en ese modo; (b) en la segunda pasada, 5 archivos de pruebas unitarias de la web no arrancaron su worker (timeout de arranque, ninguna prueba falló). **Repetí solo ese paso** (`pnpm test`: 6 + 578 + 608, verde), no toda la regresión por tercera vez.

## No verificado

- PG17; la prueba de rendimiento omitida en la regresión (se corre aparte).
- Mutación de stock/transfer/users sin repetir contra todas las pruebas; transferencias y demás pantallas sin mutar.
- Sobrevivientes web sin clasificar uno por uno.

## Restos en la PC

Seis bases `sisrep_test_*` en PG16; `E:\tmp-mut-api.sh`; `E:\pg17` detenido; `E:\wt-mut` suelto con copias modificadas de tests; temporales en `E:\tmp-mvp`.
