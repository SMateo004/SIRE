# Cierre del plan: criterios de aceptación de `PLAN.md` (fases 0 a 5)

Rama `mvp/completo`, 2026-12-07. Solo consta lo que dicen los informes y logs del repo; lo demás dice «no verificado». Ningún comando se corrió para escribir este documento.

**Cómo leer «Resultado».** Fuentes: `docs/informes/oleada-5.md` (O5), `oleada-5b.md` (O5b), `oleada-4.md` (O4), `avance-desarrollo.md` y los informes por tema. La regresión final de O5b (serial, PostgreSQL 16, un worker) dice: tipos, lint, formato, integración de API (523 + 2 omitidas), integración de `packages/db`, `test:scripts`, E2E (27 + 2 omitidas), single-origin (28 + 1 omitida) y `demo:ensayo`, **todos en verde**. Eso cubre, sin nombrarlas una por una, las pruebas citadas abajo; la prueba de rendimiento queda fuera de esa corrida.

**Quién lo corre.** *Máquina local*: la PC de desarrollo (PostgreSQL local, sin Docker). *CI*: GitHub Actions (`.github/workflows/ci.yml`). *Humano*: dueño, contador, responsable o vendedores.

Marcas: **INCUMPLIDO** = el criterio no se cumple hoy; **PENDIENTE** = depende de un tercero o de tiempo; **no verificado** = no consta.

## Fase 0: fundaciones

| Fase | Criterio | Comando que lo prueba | Resultado | Quién |
|---|---|---|---|---|
| 0 | `docker compose up` levanta todo desde cero | `docker compose up` (`docker-compose.yml`) | **no verificado en esta rama.** Consta solo en `ESTADO.md` (0A.1 y 0A.4, 2026-10-26: Compose desde cero, `/health/ready` 200). Todo `mvp/completo` se desarrolló sin Docker (`avance-desarrollo.md`; O4 «No verificado»: la imagen, `render.yaml` y `postgres:17-alpine` no se probaron) | Humano con Docker |
| 0 | **CI verde en GitHub**, no solo local | `.github/workflows/ci.yml` (trabajos `quality`, `integration` ×4, `e2e`, `e2e-single-origin`) | **INCUMPLIDO / PENDIENTE.** Esta rama nunca se subió (`pr-piloto.md`, `post-demo.md`, `reversion-y-pr.md`: «no hubo push»). El 2026-11-17 GitHub no arrancó los trabajos por un problema de facturación de la cuenta (`decisiones-piloto.md`). El último CI verde es el del PR #4 (0A, `ESTADO.md`). Defecto D-57P01 (cierre intermitente de la integración en CI) sigue abierto (`defectos-conocidos.md`) | CI |
| 0 | Un empleado sin `producto.ver_costo` no recibe costos en ninguna respuesta | `pnpm --filter @sisrep/api test:int`: `sensitive-dynamic.int.test.ts`, `sensitive-static.test.ts`, `sales.http.int.test.ts`, `inventory-purchases.int.test.ts`, `route-walk.int.test.ts` | Verde: O5 (522 + 2 omitidas) y regresión final O5b (523 + 2). `route-walk` recorre todas las rutas como Vendedor y como usuario sin permisos: sin claves de costo ni margen | Máquina local; CI no verificado |
| 0 | El PIN se bloquea tras 5 intentos y solo vale en estaciones registradas | Ninguno: no existe | **INCUMPLIDO: no está construido.** No hay verificación de PIN ni rutas de estaciones; `sales.service.ts` fija `workstationId: null`. Existe el esquema (migración 0003) y entradas de auditoría. `decisiones-piloto.md` y `mostrador-web.md`: «cada vendedor usa su propia sesión», «no hay PIN». Lo que existe para el login es un retraso progresivo sin bloqueo duro (ADR-023), no el PIN | Código por hacer |
| 0 | ADR-001 (monolito), ADR-002 (atributos JSONB), ADR-003 (kardex) | `ls docs/adr` | **Parcial, en movimiento.** En los commits solo están `001-monolito-modular.md` y `002-stack.md` (stack, no atributos); los atributos JSONB están en `027` y `034`. Al terminar este documento aparecieron **sin commitear** `003-stock-por-kardex.md` y `011-atributos-configurables-jsonb.md` (fechados 2026-12-08), que no escribí ni revisé: hasta que se fusionen, ADR-003 sigue sin existir en la rama | Humano |

## Fase 1: catálogo y buscador

| Fase | Criterio | Comando que lo prueba | Resultado | Quién |
|---|---|---|---|---|
| 1 | p95 < 300 ms con 50.000 productos: **código interno y OEM** | `pnpm test:perf` (SQL, `packages/db/src/testing/catalog-search.perf.test.ts`); por HTTP: `SISREP_PERF=1 SISREP_PERF_READS=1 pnpm --filter @sisrep/api exec vitest run --config vitest.int.config.ts --silent=false import-performance` | Cumple: 65 ms (código) y 73–78 ms (OEM) de p95 (O5) | Máquina local |
| 1 | p95 < 300 ms: **búsqueda de texto con faceta, palabras de 1–2 dígitos** | Mismo comando por HTTP | **INCUMPLIDO, excepción documentada (ADR-038).** O6: p95 328 ms. La prueba le da un techo propio de 450 ms y falla si lo supera. El dueño no la confirmó | Máquina local |
| 1 | p95 < 300 ms: **lista de stock con filtros** (la pide el criterio de rendimiento del mostrador) | Mismo comando por HTTP (`stock-performance.int.test.ts` con `SISREP_PERF=1`) | Cumple (O6, 2026-12-08): p95 215 ms sin filtros, 141 ms texto + con stock, 64 ms por ubicación | Máquina local |
| 1 | p95 < 300 ms: **facetas de un texto que coincide con todo** | Mismo comando por HTTP | **Inestable.** O6: una corrida dio 440 ms (p50 96 ms) y falló; la repetición pasó. Sin causa atribuida | Máquina local |
| 1 | p95 en PostgreSQL 17 | Igual, con `E:\pg17` | **no verificado en O5b** (se perdieron las claves del clúster). O5: un pico de 3.348 ms en «texto + faceta», una sola corrida, sin atribuir | Máquina local |
| 1 | «0 986-AF 0143» y «0986AF0143» devuelven el mismo producto | `catalog-search.int.test.ts` («código: normalizado, exacto arriba y por prefijo como parcial») y `products.int.test.ts` | Verde en la regresión. **Matiz:** la prueba de búsqueda usa `kal 90210` = `KAL-90210`, no los códigos literales del criterio; estos aparecen en `products.int.test.ts` (alta y código repetido) | Máquina local |
| 1 | Un producto sin stock muestra equivalentes con stock | `catalog-search.int.test.ts` («equivalentes: con stock, primero los idénticos, en los dos sentidos y sin transitividad») | Verde en la regresión | Máquina local |
| 1 | El admin crea un atributo desde la UI y aparece en formulario y filtros sin deploy | `attributes-admin.int.test.ts`, `attribute-facets.int.test.ts`; E2E `apps/web/e2e/attributes-use.spec.ts` (`pnpm --filter @sisrep/web e2e`) | Verde: E2E 27 de 27 tres veces seguidas (O5) y 27 + 2 omitidas en O5b | Máquina local |

## Fase 2: inventario multisucursal

| Fase | Criterio | Comando que lo prueba | Resultado | Quién |
|---|---|---|---|---|
| 2 | Dos ventas simultáneas del último ítem: una falla limpiamente | `sales.race.int.test.ts`, `sales-locks.race.int.test.ts`, `inventory-purchases.int.test.ts` («dos salidas del último ítem a la vez»), `packages/db/src/inventory.int.test.ts`, `cross-race.int.test.ts` | Verde. `cross-race`: 15 pares por HTTP, 2 rondas, 16 de 16 en PG16, sin 500 ni bloqueos (O5) | Máquina local |
| 2 | Saldo = suma de movimientos (invariante) | `packages/db/src/inventory.int.test.ts` («el saldo es la suma de los movimientos…»), `transfers.int.test.ts`, `full-flow.int.test.ts`, `cross-race.int.test.ts` | Verde. `pnpm backup:verify` también lo comprueba en la copia restaurada (O4) | Máquina local |
| 2 | RECIBIDA_PARCIAL manejada y auditada; cancelar una ENVIADA se rechaza | `transfers.int.test.ts` («recibir con diferencia…», «queda auditada en cada paso», «lo enviado no se puede cancelar»), `transfer-differences.int.test.ts` | Verde. O5b: en `transfer.service` quedan hasta 33 mutantes sin repetir contra todas las pruebas (máximo, no número real) | Máquina local |
| 2 | No se carga stock inicial sin costo unitario | `inventory-purchases.int.test.ts` («ajustes: … costo al dar de alta»), `validate-rows.test.ts`, `setup-cost.test.ts` | Verde. Regla más estricta decidida el 2026-12-03: costo mayor que 0 en todo el sistema | Máquina local |
| 2 | Un producto no puede tener dos zonas en la misma sucursal; reubicar deja un movimiento auditado | `packages/db/src/inventory.int.test.ts` («un producto tiene una sola ubicación por sucursal»), `relocation.int.test.ts` | Verde | Máquina local |

## Fase 3: compras y costo real

| Fase | Criterio | Comando que lo prueba | Resultado | Quién |
|---|---|---|---|---|
| 3 | Casos numéricos conocidos (flete + aduana prorrateados) coinciden al centavo | `costing.test.ts` (incluye 1.000 compras al azar: la suma prorrateada es igual al total), `inventory-purchases.int.test.ts` («compra con flete por valor y aduana por unidad…», «promedio ponderado… 5 → 6 → 6,2222») | Verde. Mutación de `packages/shared/costing.ts`: 27 mutantes, queda 1 (el desempate de orden, sin efecto observable: O5). `purchase.service`: 11 mutantes, 7 sin repetir contra todas las pruebas (O5b) | Máquina local |
| 3 | Costos visibles solo con permiso; quien solo tiene `compra.recepcionar` no recibe costos | `inventory-purchases.int.test.ts` («sin producto.ver_costo no viaja ningún costo, en ninguna respuesta», «con compra.registrar_costo ve el costo real de su compra…»), `sensitive-dynamic.int.test.ts` | Verde. No localicé una prueba que use únicamente el rol con `compra.recepcionar` como actor; la cubre la prueba general de «sin `producto.ver_costo`» | Máquina local |
| 3 | Al confirmar la compra, los productos con costo nuevo quedan en `PRECIO_PENDIENTE` | `full-flow.int.test.ts` («sin precio aprobado no se vende…»), `pricing.int.test.ts` | Verde para el estado inicial. Aviso de margen por línea al comprar **no existe** (`oleada-1.md`, «Informe») | Máquina local |

## Fase 4: venta rápida y margen

| Fase | Criterio | Comando que lo prueba | Resultado | Quién |
|---|---|---|---|---|
| 4 | Una venta de 3 ítems se completa en < 30 s por teclado | Ninguno mide el tiempo: `apps/web/e2e/counter.spec.ts` recorre la venta con F9 sin cronómetro | **no verificado / PENDIENTE.** Hay venta de 10 líneas con «Cobrar» a la vista y cierre de caja solo con teclado (O5), pero nadie la cronometró con vendedores | Humano (piloto) |
| 4 | Venta bajo margen sin permiso es rechazada; con permiso queda en auditoría | `sales.service.test.ts` («encendido: el vendedor sin venta.bajo_margen no puede vender», «encendido: el ADMIN autoriza con motivo y queda en auditoría»), `catalog-sale.int.test.ts` | Verde. **Matiz:** el interruptor nace apagado (decisión 22); apagado, solo hay alerta y la venta queda marcada | Máquina local |
| 4 | Costo real, cargas y margen se congelan en la venta; cambiar una tasa no altera ventas pasadas | `sales.service.test.ts` («el costo congelado no cambia si después cambia el costo del inventario», «las tasas de IVA e IT salen de la configuración»), `sales.race.int.test.ts`, `rates.test.ts` | Verde para el costo y las tasas por línea. **No localicé** una prueba que cambie la tasa y relea una venta vieja | Máquina local |
| 4 | Un producto en `PRECIO_PENDIENTE` no se puede vender | `full-flow.int.test.ts`, `pricing.int.test.ts` («un producto sin precio aprobado sigue sin venderse (409)») | Verde | Máquina local |
| 4 | La venta queda a nombre del vendedor del PIN, no de quien abrió la sesión | Ninguno | **INCUMPLIDO: el PIN no existe.** Sí se prueba que la cotización convertida queda a nombre de quien la armó (`sales.service.test.ts`), que es otra cosa | Código por hacer |
| 4 | La fórmula de margen coincide con casos validados por el contador | `domain.test.ts`, `price-for-margin.test.ts`, `sales.service.test.ts` | **INCUMPLIDO / PENDIENTE.** Las pruebas verifican la lectura A (costo 100, margen 20 % → 156,25 Bs), no la ley; el contador no validó (`ventas.md`; `PLAN.md` §1 sigue abierto) | Humano (contador) |
| 4 | Una devolución repone el stock exacto en la sucursal y ubicación indicadas; una venta anulada no se anula dos veces | `sales.service.test.ts` («movimiento inverso… una segunda anulación se rechaza», «parcial: repone en la sucursal y ubicación indicadas, al costo congelado»), `full-flow.int.test.ts` | Verde. Abiertas: S-2, S-3, S-4 (`decisiones-pendientes.md`). O5b: de 56 mutantes de `sales.service` quedan 5 | Máquina local |

## Fase 5: pulido y puesta en marcha

| Fase | Criterio | Comando que lo prueba | Resultado | Quién |
|---|---|---|---|---|
| 5 | Restauración de backup probada | `pnpm backup:verify` (respalda, restaura en una base temporal, compara cada tabla, triggers y saldo) | Local: 55 tablas, 0 diferencias (O4); `pg_dump` 11–38 s y `pg_restore` 13–44 s con 50.000 productos (O5). **Restauración en producción (Render): no verificado** (`docs/despliegue.md`, O4 «No verificado»). Tareas programadas probadas a mano, no esperé a las 21:00; **sin alertas** si falla un respaldo | Local: máquina; producción: humano |
| 5 | **Una semana de piloto sin discrepancias de stock no explicadas** | Sin comando: reconciliar el kardex del piloto | **INCUMPLIDO / PENDIENTE.** No hubo piloto | Humano |
| 5 | Auditoría visible para admin | `audit-view.int.test.ts`, E2E `audit.spec.ts` | Verde (incluye prueba de fuga de costos y secretos) | Máquina local |
| 5 | Capacitación corta a vendedores y manual de 2 páginas | Sin comando | **INCUMPLIDO la capacitación; manual no verificado.** En los commits no hay manual (solo la tarea OPS-07 de `alcance-realista.md`). Aparecieron **sin commitear** `docs/manuales/manual-vendedor.md` y `manual-admin.md`, que no escribí ni revisé: extensión y prueba con un vendedor no verificadas | Humano |
| 5 | Piloto en **una** sucursal antes de las demás | Sin comando | **PENDIENTE.** Sin datos reales todavía (D-01); acta del dueño y prueba de penetración externa, de `ESTADO.md` (nivel 2), tampoco constan | Humano |
| 5 | Monitoreo básico (logs, errores, uptime) | `pnpm estado`, `pnpm test:scripts`; `logs-no-secrets.int.test.ts` | Hecho en lo local (O4: logs con rotación, `GET /sistema/estado`). **Sin alertas activas**: nadie recibe aviso si falla un respaldo; no hubo corrida larga de varios días | Máquina local |

## Otros pendientes que no son criterios, pero afectan el cierre

- **Mutación (O6):** sobrevivientes que quedan: `stock` 63, `transfer` 32, `users-admin` 22, `pricing` 3, `cash-close` 3, `purchase` 0, `sales` 5; web 62. Detalle en `docs/informes/oleada-6.md`.
- **Cierre de la Oleada 6:** el paso 1 aparece como en curso; no consta su resultado.
- **Accesibilidad:** axe en 16 pantallas y zoom emulado; sin lector de pantalla real ni navegadores distintos de Edge (`oleada-5.md`, `ESTADO.md`). Teclado solo: no recorridos transferencias, compra, importación ni configuración.
- **Docker, Render y `postgres:17-alpine`:** sin probar (O4).
- **Tareas programadas** apuntan a `E:\wt-mvp`; al fusionar hay que reinstalarlas (`scripts\tareas\instalar.ps1 -Repo 'E:\SIS REP'`) (O4).
- **Restos en la PC:** bases `sisrep_test_*`, `E:\pg17`, `E:\wt-mut`, `E:\tmp-mut-api.sh` (O5, O5b).
- **Preguntas al dueño:** `docs/cuestionario-dueno.md`.
