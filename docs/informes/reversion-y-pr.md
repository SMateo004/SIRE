# Informe: reversión en segundo plano, README de arranque y `integracion/piloto` lista para un solo PR

Fecha: 2026-11-25. Sin push y sin `--no-verify`.

Ramas:
- `feat/reversion-segundo-plano` (en `C:\w10`);
- `integracion/piloto` (en `C:\w7`);
- `pr/piloto`, la historia lineal para el PR.

## Resultado en una línea

- `feat/importador-segundo-plano` y `feat/reversion-segundo-plano` están integradas en `integracion/piloto`.
- Revertir un lote ahora responde 202, igual que aplicarlo, y la pantalla muestra el progreso.
- El README explica cómo levantar el piloto con `docker compose`, el seed y los usuarios de demostración. Los pasos se probaron en esta PC.
- `pr/piloto` tiene una historia lineal de 72 commits sobre `main`, con el mismo árbol final.
- La regresión completa sobre el árbol final pasó entera. Las 210 mutaciones dan 206 muertas, 3 que sobreviven por diseño y 1 retirada; ninguna sobrevive sin estar prevista.

## Guía de lectura por riesgo

El orden va de mayor a menor riesgo:
- primero, lo que cambió cómo se escribe el stock;
- después, la historia del PR;
- al final, lo que no se verificó.

### 1. Riesgo alto: revertir el lote ahora corre en segundo plano

- **Qué cambió:**
  - `POST /importaciones/:id/revertir` responde **202** con el trabajo.
  - `GET /importaciones/:id/reversion` (`importacion.revertir`) da el estado y el progreso, en movimientos de stock inicial anulados.
  - La reversión misma no cambió: sigue siendo una transacción. Anula cada stock inicial con su inverso y discontinúa los productos del lote.
- **Las piezas:**
  - **El mismo trabajo de la aplicación, con un tipo.** La columna `kind` (`APPLY` o `REVERT`, migración 0025) va en `import_apply_job`. Los trabajos existentes quedan como `APPLY`.
    - El índice único parcial sigue siendo por lote: hay un solo trabajo en curso por lote, **de cualquier tipo**. Un lote nunca se aplica y se revierte a la vez.
    - Un segundo pedido de reversión recibe 409 `IMPORT_BATCH_REVERTING`.
  - **El ensayo.** `prepareRevert` corre primero en una transacción que se deshace.
    - Lo que impide revertir sigue siendo **409 en la respuesta**, sin crear trabajo: el lote no está aplicado, o un producto tuvo movimientos después.
    - **El ensayo no toma cerrojos**; la reversión real sí: el del lote y el de costo de cada producto (IMP-27).
    - Una venta que llega entre el ensayo y el trabajo hace que el trabajo termine `FAILED` con `IMPORT_REVERT_BLOCKED` y su mensaje. Nunca anula a medias.
  - **`SUCCEEDED` se escribe dentro de la transacción de la reversión.**
  - **Una falla** deja `FAILED` con «No se pudo revertir el lote: no se anuló nada. Vuelve a intentarlo.». El detalle interno va al log.
  - **Un trabajo huérfano** queda `IMPORT_REVERT_INTERRUPTED`. El código y el mensaje dependen del tipo de trabajo.
  - **El código común está en un solo lugar.** Encolar, correr, consultar y dar por huérfano sirven a los dos tipos (`enqueue`, `runJob`, `jobStatus`, `failOrphans`). Lo propio de cada tipo está en la tabla `JOB`: permiso, códigos y mensajes.
- **Lo que hay que revisar:**
  - **La reversión sigue siendo larga y tiene los cerrojos todo ese tiempo.** Con 50.000 filas, la medición síncrona anterior dio 413,2 s. Ahora la respuesta no espera, pero las ventas y los ajustes **de los productos del lote** esperan hasta que termine. Los demás productos no esperan.
  - **Supone una sola instancia de la API**, como la aplicación (MW-20).
- **Dónde leer:**
  - en `apps/api/src/modules/catalog-import/internal/import-batch.service.ts`: `requestRevert`, `prepareRevert`, `revert`, `enqueue`, `runJob` y `failOrphans`;
  - `packages/db/migrations/0025_import_job_kind.sql`.
- **Lo que lo prueba:** `import-revert-job.int.test.ts`, con 7 tests:
  - 202, conteo, lote revertido y saldo igual a la suma de movimientos;
  - la consulta de la aplicación sigue aparte;
  - el progreso a mitad, y 409 al segundo pedido;
  - una falla sin nada anulado y sin filtrar el mensaje, y el reintento;
  - 409 en el acto, sin trabajo: no aplicado, o con una venta posterior;
  - el trabajo huérfano;
  - los permisos y el motivo obligatorio.

  `import-http.int.test.ts` también se adaptó: incluye la carrera entre revertir y vender.
- **Mutaciones:** R-01 a R-08.

### 2. Riesgo medio: la pantalla de reversión consulta el progreso

- **Qué hace:**
  - Después de pedir la reversión, consulta cada segundo y muestra «Revirtiendo el lote: X de Y movimientos.» con una barra de progreso.
  - Al terminar, muestra el conteo y vuelve a leer el historial.
  - Si falla, muestra el mensaje del trabajo y deja volver a pedirla con el mismo lote y motivo.
  - El botón queda deshabilitado mientras corre.
- **Lo que hay que revisar:** a diferencia de la aplicación, **al volver a abrir la pantalla no se retoma** el progreso de una reversión en curso. El lote sigue `APPLIED` hasta que termina. Si se vuelve a pedir, la respuesta es 409 `IMPORT_BATCH_REVERTING`.
- **Mutaciones:** W-37 a W-40.
  - W-38 sobrevivió la primera vez: el test contaba como relectura del historial también las consultas de `/reversion`, porque el stub filtra por prefijo. Se corrigió el test en `d602722`, y ahora W-38 muere.

### 3. Riesgo medio: la historia lineal de `pr/piloto`

- **Cómo se armó:** con `git commit-tree`, sin tocar `integracion/piloto`.
  - Hay un commit por paso first-parent de `integracion/piloto` desde `origin/main` (`61ba5de`), en el mismo orden.
  - **Cada commit lleva exactamente el árbol de su paso.** Cada uno compila y pasa lo que pasaba en su momento.
  - El commit «wip» del catálogo, que no compilaba solo, va plegado en el siguiente (trailer `Incluye-wip`).
  - Las integraciones de otras ramas son un commit cada una, «integra …», con la lista de lo que trajeron.
  - Cada commit dice de dónde viene (trailer `Commit-original`).
  - Los commits sin merge conservan su autor y su fecha.
- **Por qué no se reescribió `integracion/piloto`:** los informes citan sus hashes. Siguen existiendo ahí, y el trailer los enlaza.
- **Lo que hay que revisar:**
  - **El árbol final de `pr/piloto` tiene que ser igual al de `integracion/piloto`.** El script lo comprueba y se niega si no lo es.
  - **El hook `pre-push` correrá gitleaks sobre los 72 commits** al subir la rama.
  - **El `main` local está atrasado** (`faaa178`): la base correcta es `origin/main`.
- **Dónde leer:** el script `build_pr_branch.py`. Va como anexo de este informe en `docs/informes/pr-piloto-armado.py`.

  Los hashes del commit de este informe, de su merge y de la punta de `pr/piloto` no pueden ir aquí: cambiarían al escribirlos. Se dan en el mensaje que entrega el trabajo.

### 4. Riesgo medio: anclas de mutaciones reparadas

- **J-06, J-08, IE-01, IE-02, IE-04 e IE-05** apuntaban al código que se movió con la reversión en segundo plano. Se actualizaron en el mismo commit.
- **IM-06 e IM-12 ya no se aplicaban** desde la aplicación por bloques (`perf/importador-bloques`): su código había cambiado de sangría y de lugar. Se repararon, y ahora corren de nuevo.
- **El script de revisión** (`check-anchors.cjs`, en el scratchpad) comprueba que cada una de las 210 anclas aparezca exactamente una vez y que no haya IDs repetidos.

### 5. Riesgo bajo: README de arranque y archivo de demostración

- **Una sección nueva del README:** «Ver el piloto funcionando (demostración)». Trae:
  - `docker compose up`;
  - el seed dentro del contenedor de la API;
  - la tabla de usuarios: `admin` (pide enrolar el 2FA), `vendedor1` y `almacen1`;
  - un recorrido sugerido;
  - qué hacer si se reinicia la API, con `reset-mfa` y `reset-password` con `--confirm-host`;
  - cómo apagar.
- **Probado en esta PC** con un proyecto aparte (`-p sisrep-prueba`, `DB_PORT=5434`), que después se borró:
  - el build;
  - el seed;
  - el login por Caddy;
  - los dos comandos de recuperación.

  El volumen `sisrep_db-data` del usuario no se tocó.
- **Lo que mostró la prueba:**
  - Esta PC ya tiene PostgreSQL en el puerto 5432.
  - En el primer arranque, la base tardó más que su healthcheck (100 s), y la API no arrancó hasta repetir `docker compose up -d`.

  Las dos cosas quedaron en el README.
- **`docs/demo/repuestos-demo.csv`:** 24 repuestos ficticios con costo y ubicación. Un test (`demo-file.test.ts`) lo lee y lo valida sin errores.
- **El seed no trae margen mínimo ni impuestos**, porque son decisiones del dueño. El README lo dice: sin margen no se puede vender.

### 6. Riesgo bajo: las integraciones en `integracion/piloto`

| Merge | Qué integra |
|---|---|
| `a224cc9` | `feat/importador-segundo-plano` (`7a7ad76`) |
| `08b2b93` | `feat/reversion-segundo-plano` hasta `5d8b1f2` |
| `ec6981e` | El arreglo de W-38 (`d602722`) |
| El merge de este informe | Este informe, la descripción del PR y MW-21 |

Todos son sin fast-forward. El árbol de cada uno es igual al de la rama integrada.

### 7. Lo que no se verificó

- **Sin CI ni push.**
- **La medición de 50.000 filas con la reversión por el trabajo no se repitió.** La medición ya pasa por `requestRevert`, pero no se corrió: son unos 10 minutos de Docker al límite.
- **Al reabrir la pantalla no se retoma una reversión en curso** (sección 2).
- **El ambiente se cayó dos veces durante la verificación.** Los resultados de abajo son de corridas posteriores. Docker Desktop se cayó dos veces:
  - Docker Desktop dejó de responder, mientras otro proyecto de la PC (`E:\gtr\garden-api`) tenía unos 6 GB en procesos de jest. La primera regresión quedó inválida desde la integración de la base.
  - La sesión se cortó a mitad de las mutaciones, y una quedó aplicada en `products.service.ts`: era una línea de mutación, y se restauró. Las mutaciones siguieron desde donde quedaron.
- **Un test web falló una vez bajo esa carga.** Fue el del margen global en `ConfigScreen`, y no se reprodujo: pasó 3 veces solo y en las suites completas posteriores. Queda anotado como intermitente bajo carga.

## Regresión completa en serie sobre `ec6981e` (árbol final)

| Paso | Resultado |
|---|---|
| typecheck, lint y formato | Sin errores |
| Unitarios web | 383 de 383 |
| Unitarios API | 418 de 418 |
| Integración de la base | 76 de 76 |
| Integración API | 334 pasan; las 2 mediciones se saltan |
| Build | Sin errores |
| E2E | 19 de 19 |

## Mutaciones (todas, sobre el árbol final)

Son las 210 del script, sobre `ec6981e`, con `node scripts/mutations.mjs` desde `apps/api`:

| Resultado | Cuántas |
|---|---|
| Muertas | 206 |
| Sobreviven por diseño: C-M20, CC-06 e IE-05 | 3 |
| Retirada: B-M12, la regla de anular dentro de la jornada, retirada el 2026-11-17 | 1 |
| Sobreviven sin estar previsto | 0 |

Al terminar cada tanda, el árbol quedó limpio.

- **Las nuevas:** R-01 a R-08 y W-37 a W-40 mueren todas.
- **Corrieron en tres tandas,** porque el ambiente se cayó dos veces (sección 7). Solo cuentan los resultados de corridas con Docker sano; las que salieron «ERROR DE CARGA» se volvieron a correr.
- **C-M15 se repitió sola.** En la tanda grande salió «ERROR DE CARGA»: hizo fallar 5 tests, pero uno de los archivos de su suite no cargó.
  - Su suite (`int-catalog`) filtra por `src/modules/catalog`, y ese prefijo también toma `catalog-import`. El archivo que no cargó fue `import-revert-job.int.test.ts`, que no tiene nada que ver con la mutación.
  - Sin mutación, ese archivo pasa 7 de 7 solo, y la suite entera pasa 76 tests (la medición se salta).
  - La falla de carga coincidió con el arranque de Docker recién reiniciado.
  - Repetida sola con Docker estable, **C-M15 muere por comportamiento**. Fallan 3 tests de `catalog-settings.int.test.ts`; el primero es «solo lo ve quien tiene margen.ver». Ninguno quedó sin cargar.

## Commits

| Commit | Rama | Qué |
|---|---|---|
| `c0f4428` | `feat/reversion-segundo-plano` | Reversión en segundo plano, 0025, pantalla, R-01 a R-08 y W-37 a W-40, anclas reparadas |
| `5d8b1f2` | `feat/reversion-segundo-plano` | README de arranque y archivo de demostración |
| `d602722` | `feat/reversion-segundo-plano` | El test de W-38 cuenta solo la lista |
| El commit de este informe | `feat/reversion-segundo-plano` | Este informe, la descripción del PR, MW-21 y el anexo del script |
| `a224cc9`, `08b2b93`, `ec6981e` y el merge de este informe | `integracion/piloto` | Merges |
| La punta de `pr/piloto` | `pr/piloto` | Historia lineal: 72 commits sobre `origin/main` |

No se hizo push de ninguna rama. La descripción del PR está en `docs/informes/pr-piloto.md`.
