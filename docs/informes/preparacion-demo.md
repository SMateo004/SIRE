# Informe: piloto listo para subir con CI y para la demostración al dueño

Fecha: 2026-11-26. Rama `demo/preparacion` (worktree `C:\w11`), desde `pr/piloto` (`e5638f5`). Sin push, sin PR, sin `--no-verify`, sin reescribir historia y sin fusionar. El árbol de `pr/piloto` no se tocó.

## Resultado en una línea

- `seed:demo` carga una tienda de demostración (sucursal central, `admin` y `vendedor`, 40 repuestos, equivalencias, precios, márgenes, impuestos y stock con ubicación), usa los servicios reales y es idempotente.
- El README se probó desde un clon limpio, siguiendo solo el README. Salieron **seis fallas**, y las seis quedaron corregidas.
- El guion `docs/demo-dueno.md` se ensayó completo contra el seed. El ensayo encontró **dos errores 500 del importador** con el Excel de la plantilla y **un bloqueo del admin** al reiniciar la API. Los tres están corregidos, con test y mutación cuando correspondía.
- El CI tiene un tope de tiempo por job, y sus comandos son los del README.
- Regresión completa en serie: **todo pasa** (web 383, API unitarios 422, base 76, API integración 340 y 2 omitidos, build y E2E 19). Ver §8.

## Guía de lectura por riesgo

Primero lo que cambia el comportamiento en producción. Después lo que solo afecta la demostración o el CI. Al final, lo que no se verificó.

### 1. Riesgo alto: el pool de la base espera 15 s por una conexión (`644b67e`)

- **Qué cambió:** `apps/api/src/infra/database/database.module.ts`. El pool de la API usaba `connectionTimeoutMillis: 2000` para **todas** las conexiones, el mismo plazo que el chequeo de salud. Ahora las consultas de trabajo esperan hasta 15 s. El chequeo de salud sigue respondiendo «down» a los 2 s con su propio temporizador.
- **Por qué:** en el ensayo, validar el Excel con errores respondió 500 a los 22 s («timeout exceeded when trying to connect»). Un checkpoint de PostgreSQL en el disco lento (8 s de sync) demoró la apertura de conexiones nuevas, y la validación abre tres en paralelo.
- **Qué revisar:** que 15 s no oculte una base caída. El chequeo `/health/ready` sigue en 2 s; lo único que se alarga es la espera de una consulta antes de fallar.
- **Pruebas:** `database.module.test.ts`, con una base falsa que acepta la conexión y no contesta. Comprueba dos cosas: una consulta sigue esperando después de 3,5 s, y el chequeo dice «down» antes de 3 s. La mutación **DB-01** (volver al plazo de 2 s) muere.

### 2. Riesgo alto: el resumen de un lote con errores ya no da 500 (`c626eb5`)

- **Qué cambió:** `ImportBatchService.summary`. Multiplicaba cantidad por costo con los valores crudos, también en las filas que la validación ya marcó como inválidas. Con la cantidad «2,5», `decimal.js` lanzaba una excepción y la respuesta entera era 500, sin reporte. Ahora una cantidad o un costo ilegible cuenta como 0 (supuesto PD-5).
- **Qué revisar:** el total valorizado de un lote **con errores** suma solo lo legible. Ese lote no se puede aplicar.
- **Pruebas:** un test nuevo en `import-batch.int.test.ts` (cantidad «2,5» y costo en texto). La mutación **C-M22** muere.
- **Nota:** `demo-file.test.ts` valida los dos Excel de la demo, pero solo con el lector y la validación, no por HTTP. Por eso no vio este error.

### 3. Riesgo medio: el admin quedaba sin poder entrar después de reiniciar la API (`6383ef3`, `700209d`)

- **Qué pasaba:** sin llaves en `.env`, la API de desarrollo genera llaves efímeras del 2FA. Al reiniciarla, el secreto TOTP del admin quedaba cifrado con una llave que ya no existe («No se pudo verificar el código»). Además, el README de recuperación solo decía `reset-mfa`, y con eso no alcanza: el 2FA solo se enrola en la sesión que cambia la contraseña temporal.
- **Qué cambió:** solo el README, no el código.
  - El arranque rápido construye las imágenes y genera las llaves **antes** de levantar. Usa los generadores dentro de la imagen de la API, así que no hace falta Node.
  - La recuperación pide `reset-mfa` y después `reset-password`.
  - Se avisa de `>>` en PowerShell y se da la alternativa probada: `Out-File -Encoding ascii`, que Compose lee.
- **Probado en el clon:**
  - el bloqueo, tras recrear la API;
  - la recuperación con los dos comandos;
  - con llaves fijas, el admin vuelve a entrar con el mismo 2FA después de `docker restart`.
- **Qué revisar:** si para el piloto en la tienda conviene que la API de desarrollo **se niegue** a arrancar sin llaves cuando ya hay usuarios con 2FA, en vez de generar efímeras. No lo cambié: tocaría el arranque de la API y la ADR-020.

### 4. Riesgo medio: plazos del CI y tests dependientes del tiempo (`3214cec`, `13a7324`)

Ver §5 y §6.

### 5. Riesgo bajo: `seed:demo` (`9dabeb0`)

- **Qué hace:** `apps/api/src/cli/seed-demo-core.ts` crea su propia organización (PD-7) con los servicios reales: `ProductsService.createIn`, `StockService.recordInitialStock`, `PricingService.setPrice`, `SettingsService` y `CatalogSettingsService`. Solo las equivalencias van por SQL, porque no tienen API (PD-10).
- **Idempotente:** salta lo que ya existe (SKU, precio, márgenes, impuestos distintos de los por defecto). Se niega si la base tiene otra organización.
- **Pruebas:** `seed-demo.int.test.ts`, con 5 tests:
  - lo que crea;
  - saldo igual a la suma de movimientos;
  - cada precio deja el margen mínimo con IVA más IT;
  - una segunda corrida no cambia ninguna tabla;
  - la negativa.
- **Mutaciones:** SD-01 (crear de nuevo lo existente) y SD-02 (precios bajo el margen) mueren.
- **Corrida real:** 13 a 18 s en el contenedor, y lo mismo por Node (`pnpm db:seed:demo`).

### 6. Riesgo bajo: documentación y datos de la demo

- `docs/demo-dueno.md`: el guion y las preguntas para el dueño.
- `docs/demo/*.xlsx` y el generador.
- `.gitattributes`, con `*.xlsx binary`.
- El README.

## 1. Qué se hizo, commit por commit

| Commit | Bloque |
|---|---|
| `9dabeb0` | `seed:demo`, con test de integración y mutaciones SD-01 y SD-02 |
| `a319dca` | README de arranque reproducible; `.env.example` con `MIGRATION_DATABASE_URL` |
| `644b67e` | Arreglo del pool de la API (DB-01, PD-1) |
| `0eb0f78` | `start_period: 300s` para la base de Compose (PD-2) |
| `13a7324` | Esperas por plazo en los tests de trabajos del importador, 120 s por test de integración y 31 pares en el test de tiempos del login (PD-3) |
| `3214cec` | Workflow de CI, solo: topes de tiempo y 300 s de arranque de PostgreSQL (PD-4) |
| `f4a2468` | Los dos Excel de la demo, el generador y su test |
| `c626eb5` | Arreglo del resumen del lote con errores (C-M22, PD-5) |
| `6383ef3` | README: llaves fijas y recuperación completa del 2FA (PD-6) |
| `46f01cb` | Guion de la demo con las preguntas para el dueño, y supuestos PD-7 a PD-11 |
| `d5e1134` | `*.xlsx binary` en `.gitattributes` |
| `700209d` | README: el camino con Node no pisa el `.env` con llaves |

## 2. Clon limpio: qué fallaba siguiendo solo el README

El clon está en `C:\clon-demo`, una carpeta nueva sin `node_modules`.
- Proyecto de Compose aparte (`-p sisrep-limpio`) y `DB_PORT=5434`, para no tocar el proyecto `sisrep` ni el volumen del usuario.
- Al terminar, `docker compose -p sisrep-limpio down -v` borró solo el volumen de prueba del clon.

| # | Paso | Qué falló | Arreglo |
|---|---|---|---|
| 1 | `docker compose up -d --build` | `db` quedó *unhealthy*: la inicialización del volumen tardó más de los 100 s (`interval` × `retries`), y `migrate` y la API no arrancaron | `start_period: 300s` (PD-2). Verificado desde cero: después del arreglo arrancó sola, sin repetir `up` |
| 2 | `pnpm db:migrate` | `.env.example` no tenía `MIGRATION_DATABASE_URL` | Agregada (`a319dca`) |
| 3 | Importar el Excel de la plantilla | 500 por el plazo de conexión del pool | §1 de la guía de lectura |
| 4 | Ver el reporte de un lote con errores | 500 por la cantidad «2,5» | §2 de la guía de lectura |
| 5 | Reiniciar la API durante la demo | El admin no podía entrar; el README no alcanzaba para recuperarlo | §3 de la guía de lectura |
| 6 | Camino con Node: `cp .env.example .env` | Pisaba las llaves del paso 2, y `DB_PORT=5432` del ejemplo cambiaba el puerto del compose | README (`700209d`) |

**Tiempos en esta PC** (8 GB, Docker Desktop con WSL2):

| Paso | Tiempo |
|---|---|
| Primer `docker compose up -d --build` desde cero | 90 min. Casi todo en una capa: `COPY --from=build --chown=node:node /app /app` de la imagen de la API, 33 min, más 2,5 min de `unpacking` |
| Reconstruir la imagen de la API con caché | 290 s |
| `seed:demo` | 13 s |
| `pnpm install` en el clon, con el almacén de pnpm ya lleno | 27 s |
| `pnpm build` | 11 s |
| `pnpm db:migrate` | 3 s |
| `pnpm test` (web 383, API 422) | 52 s |

El `COPY --chown` de todo `node_modules` es candidato a mejora: copiar solo producción, o `--chown` en una capa más chica. No lo cambié: tocaría el Dockerfile que usa la imagen de producción. Queda propuesto.

## 3. Ensayo del guion contra el seed

Se recorrió el guion en el navegador sobre el clon. En la venta, la cotización, la caja, la compra y la importación se usaron los usuarios del seed con contraseñas y 2FA de prueba, generados en esa corrida.

| Paso | Resultado | Tiempo |
|---|---|---|
| Importar el Excel con errores | Después de los arreglos: 7 errores y 3 advertencias por fila | Reporte en < 2 s |
| Importar el Excel corregido | Validado; 7 ubicaciones, 1 marca y 1 categoría por aceptar | 614 ms |
| Aplicar | 10 productos y 9 movimientos | Unos 3 s |
| Aprobar precio (IMP-007) | «Precio vigente: Bs 1.750,00» | — |
| Búsqueda por OEM con espacio y en minúsculas | 3 resultados con stock y ubicación | 32 ms |
| Equivalentes de un producto sin stock | 2 idénticos con stock | 43 ms |
| Búsqueda por vehículo con año | **Sin resultados**: no hay compatibilidad | 133 ms |
| Búsqueda por nombre y modelo | Encuentra | 31 ms |
| Compra con flete (2 × 390 + 300) | Costo real Bs 540 por unidad | — |
| Venta de 3 ítems por teclado, F9 | Venta N.º 1 | 287 ms |
| Venta bajo el margen como vendedor | Se bloquea y ofrece guardar la cotización | — |
| La misma, como admin | Diálogo con motivo obligatorio; venta N.º 2 bajo el margen | — |
| Cotización impresa | `window.print`; el CSS de impresión oculta el menú | — |
| Devolución de 1 bujía (QR) | **Sin pantalla.** Por la API: 200 | 402 ms |
| Anulación de la venta N.º 2 | **Sin pantalla.** Por la API: 200 | 110 ms |
| Cierre de caja con diferencia de Bs -7 | Cerrado, con motivo | — |

Nada se sintió lento en el mostrador: búsqueda, venta y equivalentes respondieron en menos de 0,3 s. Lo lento es la puesta en marcha: el primer build y el primer arranque de la base.

**Detalles que el dueño puede notar.** Están en la tabla «Qué no mostrar» de `docs/demo-dueno.md`:
- importes con 4 decimales («Bs 540,0000» en la compra, «535.0000» al convertir una cotización);
- los equivalentes no muestran precio;
- las ubicaciones nuevas se aceptan con una casilla por ubicación;
- los precios se aprueban de a uno, sin costo ni precio sugerido al lado;
- la venta convertida desde una cotización queda a nombre del admin, no del vendedor que la armó;
- en la caja, «Completadas» no descuenta la devolución, que aparece en su propia línea;
- el código repetido del reporte se muestra normalizado («IMP001» en vez de «IMP-001»);
- no hay comprobante de venta impreso.

## 4. Supuestos

Todos están en `docs/decisiones-piloto.md`, sección «Preparación de la demo y del CI», como **PD-1 a PD-11**:
- pool;
- `start_period`;
- tests por plazo;
- topes del CI;
- resumen con errores;
- llaves de la demo;
- organización, contraseñas, precios, equivalencias y códigos OEM del seed.

## 5. CI

**Comandos.** Cada job de `.github/workflows/ci.yml` corre los comandos de la sección «Tests» del README, sin diferencias:
- `quality`: `pnpm install --frozen-lockfile`, `build:packages`, `format:check`, `check:lint-ignores`, `typecheck`, `test`, `build`, `verify:dist`.
- `integration`: `pnpm test:int`.
- `e2e`: `pnpm --filter @sisrep/api... build`, `scripts/e2e-db.sh`, Playwright y `pnpm --filter @sisrep/web e2e`. La única diferencia es `playwright install --with-deps`, que instala las librerías del sistema del runner.
- `search-performance`: `pnpm test:perf` con 50.000 productos.

**Topes y paralelismo** (`3214cec`, PD-4). Antes ningún job tenía tope, y un cuelgue gastaba las 6 h por defecto.

| Job | Medido en local | Tope | Paralelismo |
|---|---|---|---|
| `quality` | Unos 5 min | 20 min | — |
| `integration` | En serie: unos 26 min la API y 4 la base | 45 min | Archivos en paralelo, como hoy. `SISREP_TEST_DB_STARTUP_MS=300000`: cada archivo levanta su PostgreSQL y en el runner arrancan varios a la vez |
| `e2e` | 7 min los 19 tests, más el build y Chromium | 30 min | Un worker (`playwright.config`) |
| `search-performance` | Hook de carga de hasta 10 min | 25 min | — |
| `secrets`, `dependencies` | — | 10 min (ya estaban) | — |

**Jobs que podrían fallar por tiempo:**
- `integration`: los tests de trabajos del importador (aplicar y revertir en segundo plano) y `import-performance`. Por eso las esperas de los trabajos pasaron a una fecha límite de 60 s, y el plazo por test a 120 s.
- `e2e`, si el runner tarda en levantar PostgreSQL.
- **Las mutaciones no corren en el CI** (210 + las nuevas; horas en local).

**Propuesta, sin implementar:** un workflow nocturno o manual que reparta las mutaciones por suite con `strategy.matrix`. Seis grupos (ventas e inventario, catálogo e importador, roles y permisos, buscador, web, configuración y reporte), `max-parallel: 3` y `timeout-minutes: 90` cada uno. Falla solo si sobrevive una mutación que no está marcada «sobrevive por diseño».

## 6. Riesgos de subida: lo que puede fallar en CI y no en local

| Riesgo | Estado |
|---|---|
| Rutas de Windows | `scripts/e2e-db.sh` usa `pwd -W` solo si existe (Git Bash) y `MSYS_NO_PATHCONV`. Los tests resuelven los archivos de datos con `new URL(…, import.meta.url)`, no con rutas del sistema. Sin cambios |
| CRLF | `.gitattributes` con `* text=auto eol=lf`. Ahora también `*.xlsx binary` (`d5e1134`). Los `.xlsx` ya se guardaban sin tocar: blob igual al archivo |
| Bit de ejecución | `scripts/e2e-db.sh` y `.githooks/pre-push` están en el índice como `100755`. El CI llama a `scripts/e2e-db.sh` directo: funciona |
| Arranque de la base: 120 s por defecto frente a 540 s en local | El CI usa 300 s (`SISREP_TEST_DB_STARTUP_MS`). En local seguimos necesitando 540 s y `--hookTimeout=700000` con poca memoria libre. Un runner de GitHub (4 núcleos, 16 GB) debería arrancar en mucho menos |
| `auth.int` intermitente (tiempos del login) | Compara la mediana de 31 pares en vez de 15 (`13a7324`). Sigue dependiendo del ruido del runner: si vuelve a fallar en CI, es candidato a marcar como `retry: 2` en ese test solo, no a bajar el umbral |
| `import-revert-job` intermitente | La espera pasó de un número de vueltas a una fecha límite de 60 s (`13a7324`). El plazo por test es 120 s |
| `pnpm audit` y osv-scanner | Dependen del día: una vulnerabilidad nueva publicada después de hoy hace fallar `dependencies` sin cambios en el código |
| Primer build de imágenes | El CI no construye las imágenes de Docker. Los 90 minutos del §2 solo afectan a quien levanta la demo |
| Llaves efímeras | No afectan al CI: los tests generan sus llaves en cada corrida |

## 7. Qué NO pude verificar

- **El CI en GitHub.** No hubo push. Los topes salen de tiempos locales, y el comportamiento con archivos en paralelo en el runner es una estimación.
- **La impresión en papel.** Se verificó que «Imprimir» llama a `window.print` con el CSS de impresión; no se imprimió.
- **El enrolamiento del 2FA con un teléfono real.** Se usó la clave manual con un generador TOTP local.
- **«Corregir cierre» de la caja.** El botón existe; no se probó.
- **El guion con el dueño.** Las preguntas del final dependen de su reacción.
- **`docker compose` en PowerShell de punta a punta.** Se probó `Out-File -Encoding ascii`; el resto del ensayo fue en Git Bash.
- **Un segundo clon en otra PC.** Todo corrió en esta máquina, con el almacén de pnpm y las imágenes base ya descargadas. En una PC nueva, `pnpm install` y el primer build tardan más.

## 8. Pruebas

- **Nuevas:**
  - `seed-demo.int.test.ts` (5);
  - `demo-file.test.ts` (+2);
  - `database.module.test.ts` (2);
  - `import-batch.int.test.ts` (+1).
- **Mutaciones nuevas:** SD-01, SD-02, DB-01 y C-M22. Las cuatro mueren, cada una corrida sola sobre su suite.
- **Regresión completa en serie** sobre `700209d` (el árbol de este informe, menos el informe mismo):

| Paso | Resultado | Duración |
|---|---|---|
| typecheck, lint, format | sin errores | 36 s |
| Web, unitarios | 383 de 383 (37 archivos) | 21 s |
| API, unitarios | 422 de 422 (45 archivos) | 37 s |
| Base, integración | 76 de 76 (8 archivos) | 3 min |
| API, integración, en serie | 340 pasan y 2 omitidos (38 archivos y 2 omitidos) | 24 min |
| Build | sin errores | 8 s |
| E2E contra la API real | 19 de 19 | 8 min |

## 9. Limpieza

- El stack del clon se apagó con `docker compose -p sisrep-limpio down -v`. Borró solo su red y su volumen de prueba.
- Se detuvo el servidor local que servía los Excel al navegador y se cerró la pestaña.
- **No queda ningún contenedor corriendo.** Los contenedores detenidos del proyecto `sisrep` del usuario (de hace semanas) y su volumen `sisrep_db-data` no se tocaron. Tampoco los contenedores detenidos de corridas anteriores de Testcontainers.
- No queda ningún proceso de Node, Vitest ni Playwright.
- `C:\clon-demo` sigue en disco, con su `.env` de prueba (llaves y contraseñas de desarrollo, ignorado por git). Se puede borrar la carpeta entera.
