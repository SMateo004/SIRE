# Avance del desarrollo del MVP (modo autónomo)

Rama `mvp/completo`, worktree `E:\wt-mvp`. Sin push, sin Docker, sin tocar bases ajenas.

## Estado

| Oleada | Estado |
|---|---|
| Punto de partida | Hecho: la punta de la pila era `flujos/correcciones-admin` (contiene `integracion/demo`, `flujos/alta-producto`, `ux/coherencia`, `feat/render-sin-docker`). Fusionada con `merge --no-ff` sobre `main` |
| 1 Brechas conocidas | Hecho salvo lo listado en `docs/informes/oleada-1.md` (aviso de margen en compras y auditoría de usuarios y roles: solo informe) |
| 2 Transferencias | En curso: migración 0030, permiso `transferencia.ver`, `StockService` (tránsito), módulo `transfers` y `transfers.int.test.ts` (19 pruebas) hechos; pantalla web `/transferencias` (solicitar, enviar, recibir, cancelar, lista con filtros) y sus pruebas hechas; faltan mutaciones, E2E, demo:ensayo, ADR-017, supuestos y regresión |
| 3 (nueva numeración del encargo): 0 cierre, 1 diferencias de transferencia, 2 usuarios y roles, 3 auditoría visible, 4 atributos y compatibilidad | Construida; informe en `docs/informes/oleada-3.md`. Pendiente de verificar: E2E y demo:ensayo (Chrome del usuario abierto), nunca ejecutados para los pasos 1 a 4 |
| 4 Operación | Pendiente |
| 5 Calidad | Pendiente |
| 6 Documentación | Pendiente |

## Siguiente paso

Oleada 2 (cerrada, sin Oleada 3): transferencias entre sucursales. Informe en `docs/informes/oleada-2.md`. La regresión de la Oleada 1 está en `docs/informes/oleada-1.md`.

## Cierre de la Oleada 3 (terminada)

Regla nueva: ya no se exige Chrome cerrado; se corre con 3 GB libres o más (si no, 1 worker y se reporta). Memoria libre antes de cada corrida: 2,5 GB (E2E, ya iniciado con un worker por defecto) y 3,5 GB (demo).
Hecho sobre el código final:
1. Integración completa en serie: 53 archivos, 485 tests verdes (2 omitidos). Unitarios API 494, web 555, db 6. Typecheck, lint y check:lint-ignores limpios.
2. E2E completo: 24 pasaron, 2 omitidos (single-origin), 0 fallos. demo:ensayo: 21 pasos ok (el paso 12 falló una vez por un selector viejo, «· bloqueado», ya corregido). Sin pruebas intermitentes, no hizo falta repetir 5 veces.
3. Atributos del admin en alta, edición y facetas del buscador, con E2E (crear, usar, filtrar).
4. Capturas a 1366x768 y 125 % de Transferencias, Diferencias, Usuarios, Roles, Auditoría y Atributos, con axe, desborde y h1 sin hallazgos.
5. Seguridad de usuarios y roles: motivo obligatorio y auditado en cada edición de permisos, sin autoconcesión que salte la auditoría, sin hashes ni contraseña temporal fuera de su respuesta ni en logs (users-roles-security.int.test.ts).

No verificado:
- El detalle de auditoría muestra claves técnicas (p. ej. roles.1.name).
- Las facetas cuentan solo coincidencias exactas y no aparecen en búsquedas por código.
- Crear o renombrar roles sigue en backlog.
- Los 2 E2E de single-origin se omiten en este entorno.
- Atajos de teclado solo en búsqueda, venta y compra; las pantallas de admin usan Tab/Enter/Esc.
- Mutaciones del lado web solo por muestreo.
- Lector de pantalla real y navegadores distintos de Edge: no probados.

## Oleada 4 (terminada)

Paso 1: PostgreSQL 17.12 (EDB, zip verificado con su sha256) en E:\pg17, sin servicio, puerto **5434** (el 5433 lo ocupa otro proceso de esta máquina, no se tocó). URL en C:\secretos\pg17-url.txt.
Migraciones: desde cero y desde 27 dan el mismo esquema en 16.11 y 17.12 (pg_dump idéntico, `scripts/migraciones-versiones.mjs`).
Integración sobre 17: 484 de 485 pasaron; la que falló (meta-test de password.int, timeout de 120 s) pasa sola en 34 s: fue carga de la PC con otras tareas en paralelo.
Hecho también: detalle de auditoría con nombres del glosario, respaldos programados (D:\sisrep-respaldos) con revisión de espacio, pnpm estado.
E2E sobre 17: 22 de 24 en la primera corrida; audit.spec (texto viejo del detalle) corregido y back-button intermitente bajo carga (pasa 2 de 2 al repetirlo). demo:ensayo sobre 17: 21 pasos ok. Una copia real de la demo con 27 migraciones, restaurada en 17, migra a 32 sin perder datos. single-origin: 2 de 2 con E2E_SINGLE_ORIGIN=1 (el test pedía la cookie con la URL equivocada).
Monitoreo: logs con rotación (LOG_DIR), errores con conteo, pnpm estado, docs/monitoreo.md.
Oleada 4 terminada: despliegue revisado, regresión final verde en PG16 (ver docs/informes/oleada-4.md). Falta borrar E:\pg17 a mano (la herramienta lo bloquea).
Para reanudar: `export PATH=/e/pg17/bin:$PATH; pg_ctl -D 'E:\pg17\data' -o "-p 5434 -c listen_addresses=127.0.0.1" -l 'E:\pg17\log.txt' start`.

## Oleada 5 (en curso)

Bloque 1 hecho: tareas con StartWhenAvailable, reintentos y ruta estable (sin depender del worktree), documentadas; GET /sistema/estado y panel «Estado del sistema» en Inicio (solo ADMIN) con aviso a las 36 h. Bloque 2 hecho: Idempotency-Key en Cobrar, compra, crear producto (y alta guiada), solicitar/enviar/recibir transferencia, aplicar lote y cierre de caja (interceptor en infra/idempotency; la segunda petición simultánea recibe la misma respuesta); la web reutiliza la clave mientras la petición sigue en curso o tras un corte de red; botones bloqueados con `loading`, y guarda de re-entrada en el cierre de caja. Prueba de integración con dos peticiones simultáneas por operación (9 tests). Bloque 3 hecho: cross-race.int.test.ts corre por HTTP los 15 pares (con la misma operación dos veces) entre venta, anulación, devolución, envío de transferencia y compra del mismo producto, 2 rondas cada uno: ningún 500 ni bloqueo en cruz, y el saldo es igual a la suma de movimientos y a lo que las operaciones aceptadas indican (16 de 16 en PG16). Bloque 4 en curso (mutaciones en E:\wt-mut con scripts/mutar.mjs, un solo worker: 2,8 GB libres; la primera tanda no valía: faltaba compilar packages/shared en el worktree y todos los mutantes «morían» por eso, así que la herramienta ahora exige la línea base verde). Bloque 6 en curso: perf-reads.ts mide búsqueda con facetas, stock, 5.000 transferencias y 100.000 eventos de auditoría con SISREP_PERF=1 SISREP_PERF_READS=1. Bloque 5 hecho en lo que no depende de las mutaciones: route-walk.int.test.ts recorre TODAS las rutas como Vendedor y como usuario sin permisos (halló un 500 real: el error de /cotizaciones/:id/imprimir salía con Content-Type HTML; corregido en el filtro de errores), cabeceras de seguridad (nosniff, sin marcos, CSP, HSTS, referrer) en todas las respuestas, CORS sin permisos a orígenes ajenos, archivos hostiles del importador (UTF-16, Latin-1, bytes nulos, fórmulas como texto, 50.000 filas con comas decimales y códigos repetidos), pnpm audit de producción: 1 baja (minimatch vía @fastify/static; sin ruta alcanzable con entrada de usuario). Orden de lo que sigue: 4 mutaciones, 5 seguridad, 6 rendimiento, 7 estabilidad E2E, 8 accesibilidad, 9 regresión. E:\pg17 existe (detenido; la clave se borró: se restablece con pg_hba en trust local).

## Comandos para reanudar

```bash
cat > /e/tmp-mvp/env.sh <<'X'
export TEMP='E:\tmp-mvp' TMP='E:\tmp-mvp' npm_config_store_dir='E:\pnpm-store-mvp'
export DATABASE_URL="$(tr -d '\r\n' < /c/secretos/sisrep-db-url.txt)"
cd /e/wt-mvp
X
source /e/tmp-mvp/env.sh
git status; git log --oneline -10
pnpm typecheck && pnpm lint && pnpm test && pnpm test:int
```

`DATABASE_URL` (solo en el entorno, nunca impresa) hace que las suites de integración creen bases `sisrep_test_<hex>` temporales y las borren.

Oleada 5, bloque 6 (rendimiento con 50.000 productos), cifras medidas con un solo worker y 2,8 GB libres.
PostgreSQL 16.11 y 17.12 (E:\pg17, puerto 5434, no se borra). La búsqueda de texto ordena los exactos por `ts_rank`
(`word_similarity` sobre 50.000 coincidencias costaba ~200 ms). Código interno y OEM cumplen (<100 ms p95). Las
búsquedas de texto que coinciden con TODO el catálogo con facetas quedan en 330–520 ms p95: NO cumplen 300 ms
(límite medido, no corregido). Respaldo: pg_dump 11–38 s y pg_restore 13–44 s (16/17). Reversión de 50.000 filas
250–333 s. Un pico de 3,3 s en PG17 (una sola corrida) no se pudo atribuir.

Oleada 5 cerrada (2026-12-05): los nueve bloques están hechos o documentados como no cumplidos; el resumen, las cifras y lo no verificado están en `docs/informes/oleada-5.md` y la guía en `docs/guia-lectura-oleada-5.md`. Pendientes que dejo a propósito: mutación de los servicios con base de datos, búsquedas de texto de 300 ms o más sobre catálogos completos y la lista de stock con filtros, `format:check` (44 archivos previos).

Oleada 5b, punto 1 (rendimiento), causa medida (2026-12-06): el commit anterior a los atributos configurables (`5b09f23`) ya tenía búsqueda de texto de 590–646 ms y lista de stock de 525–788 ms p95 con 50.000 productos; el commit actual da 524–562 ms y 406–774 ms. Los atributos y las facetas no empeoraron nada importante: la causa son las formas de las consultas (CTE de exactos que calcula y agrega ~50.000 filas; lista de stock que suma el saldo de cada fila antes de ordenar y sin índice por nombre ni trigrama en los códigos). Siguiente: corregir con índices y consultas más baratas, sin tocar la semántica (parciales siempre visibles, facetas solo sobre los exactos).

Oleada 5b, punto 1, correcciones (2026-12-06): (a) lista de stock: elige la página antes de calcular el saldo, con índices `product (organization_id, name, id)` y trigramas sobre `product_code.normalized_code` (migración 0032); (b) búsqueda: los parciales excluyen a los exactos con `not (name_tsv @@ …)` en vez de un anti-join (evaluaba `<%` sobre las 50.000 filas), los números se evalúan antes que `<%`, y el contrato admite `facets=none|only` (la pantalla pide resultados y después facetas); (c) hallazgo de método: el perfilador de SQL de la medición envolvía cada conexión una vez por préstamo y las capas se acumulaban, de modo que las cifras de la Oleada 5 (y las de la línea base de esta oleada) estaban infladas por la medición misma; corregido. La prueba de rendimiento ahora falla si búsqueda, facetas o lista de stock superan 300 ms de p95.

Oleada 5b, punto 2 (2026-12-06): mutación de los servicios con base de datos en el worktree `E:\wt-mut`, un solo worker, solo con sus pruebas de integración. Mutantes registrados / sobrevivientes: purchase 11/7, pricing 10/4, cash-close 29/6, sales 56/32 (5 tras repetir los 32 con `sales.service.test.ts`), stock 145/65, transfer 149/33, users-admin 96/22. Web: 83 sobrevivientes antes, 67 después de los tests nuevos (alta guiada 34→28, compra 10→4, precio 9→6, anulación/devolución 10→9; caja, venta, líneas y costeo sin cambio). Detalle en `docs/informes/oleada-5b.md`.

Oleada 6 (cierre), paso 1 (2026-12-08 00:05): repetición de sobrevivientes de servicios con base de datos contra pruebas unitarias y de integración del módulo, tope de 2 h (hasta ~02:05). Worktree `E:\wt-mut` reiniciado en `mvp/completo`.

Oleada 6 (2026-12-08): mutación, tests, documentos, capturas y rendimiento terminados (docs/informes/oleada-6.md). Siguiente: limpieza y regresión final completa.

Oleada 6 cerrada (2026-12-08): regresión final completa en verde. Ver docs/informes/oleada-6.md.

## Cierre de desarrollo (modo autónomo final, encargo del 2026-12-08)

Bloques A (verificación), B (calidad), C (documentos y limpieza), D (regresión, respaldo, informe).
Para reanudar: `source /e/tmp-mvp/env.sh` (TEMP en E:, demo de ensayo separada: `sisrep_demo_ensayo7`, puerto 8091,
`SISREP_DEMO_DIR` propio; **nunca** correr demo:* sin esas variables: la del usuario usa los valores por defecto).
Si `E:\tmp-mvp\env.sh` no existe, recrearlo con esas variables y `DATABASE_URL` leída de `C:\secretos`.

| Bloque | Estado |
|---|---|
| B3 tests de contraseñas | Hecho |
| B2 ADR-038 y medición de la errata | Hecho (falta correr la medición: va con la regresión) |
| A1–A4 | En curso: inventario de brechas |
| B1 mutación | Pendiente |
| C1–C5 | Pendiente (revisar sobre lo hecho en la Oleada 6) |
| D1–D3 | Pendiente |

Inventario del bloque A (2026-12-08). Falta además de A1–A4: PIN y estaciones (D-06), equivalencias administrables,
costo nuevo → PRECIO_PENDIENTE (configurable), historial de costos, aprobación de precios por lote (F13), seed ≥ 5.000.
Orden de tandas (una a la vez; reglas en E:\tmp-mvp\brief.md): T1 estado del sistema, aviso de margen en compras y
test de los dos formatos; T2 historial de movimientos, cambiar ubicación y ajustes; T3 comprobante de venta, historial
de costos, PRECIO_PENDIENTE; T4 precios por lote; T5 administración sin consola y equivalencias; T6 PIN y estaciones;
T7 seed.

**Corte por límite de uso (2026-12-08).** T1 construida y commiteada (a2fb650, 8cb49fc, cec03aa y el test de falla).
FALTA de T1: la verificación completa quedó interrumpida (formato, lint, typecheck, unitarios de API y web,
integración de system-status, purchases y búsqueda). Hecho además: B2 y B3. Siguiente: verificar T1, luego T2.
Verificar: `source /e/tmp-mvp/env.sh; pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm test:int`

## Varias tiendas y admin de plataforma (ADR-039, encargo del 2026-12-10)

**Hecho (solo servidor):** migración 0033; identidad de plataforma con 2FA y `create-platform-admin`; ingreso
con o sin código de tienda; alta única de tienda; API `/api/v1/plataforma/...` (tiendas, sucursales, usuarios,
soporte, auditoría, estado del sistema); suspensión; consultas por id con organización; numeración por tienda;
pruebas de dos tiendas (`apps/api/src/two-stores.int.test.ts`). Supuestos S-28 a S-35.

**Siguiente (web):** campo opcional «Código de tienda» en el ingreso; tratar `kind: 'platform'` en la sesión;
pantallas de plataforma; quitar del Inicio de la tienda el panel de estado del sistema (`GET /sistema/estado`
ya no existe: es `/plataforma/sistema/estado`); aviso de sesión de soporte; textos de las acciones nuevas.

**Pendiente, fuera de este encargo:** RLS, claves foráneas compuestas, facturación del alquiler, otros tipos de
negocio.

**Comandos:** `source /e/tmp-mvp/env.sh; pnpm build:packages; cd apps/api; npx vitest run --config
vitest.int.config.ts --maxWorkers=1 --no-file-parallelism`.

## Web de la plataforma (ADR-039)

Hecho: ingreso con código de tienda; zona `/plataforma` (tiendas, detalle con sucursales y usuarios, soporte, auditoría, estado del sistema, que salió del Inicio de tienda); `POST /auth/logout` en soporte ya no borra la cookie de la plataforma.
Siguiente paso: E2E de la plataforma y probarla contra la API real en el navegador.
Comandos: `pnpm --filter @sisrep/web exec vitest run src/screens/platform src/screens/login --maxWorkers=1`.
