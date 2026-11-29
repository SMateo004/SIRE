# Informe: integración, carrera de la configuración, aplicación en segundo plano y medición de la reversión

Rama `feat/importador-segundo-plano` en `C:\w9`, creada desde `integracion/piloto` después de integrar `perf/importador-bloques`. Fecha: 2026-11-24. Sin push y sin `--no-verify`.

## Resultado en una línea

`perf/importador-bloques` quedó integrada en `integracion/piloto` con la regresión en verde. La carga de la configuración ya no pisa lo editado. Aplicar un lote responde 202 y la pantalla muestra el progreso: con 50.000 filas, el 202 llega en 0,6 s y la aplicación termina en 93,7 s. **La reversión de 50.000 filas tarda 413,2 s (casi 7 minutos), en una sola petición HTTP: es el riesgo nuevo de este informe.**

## Guía de lectura por riesgo

El orden va de mayor a menor riesgo:
- primero, lo que cambió cómo se escribe el lote;
- después, lo que cambió en las pantallas;
- al final, lo que no se verificó.

### 1. Riesgo alto: aplicar el lote ahora corre en segundo plano

- **Qué cambió:**
  - `POST /importaciones/:id/aplicar` responde **202** con el trabajo.
  - `GET /importaciones/:id/aplicacion` da su estado (`QUEUED`, `RUNNING`, `SUCCEEDED`, `FAILED`) y el progreso (filas hechas de las que crean producto).
  - La aplicación misma no cambió: sigue siendo una transacción por bloques de 1.000 filas, todo o nada.
- **Las piezas:**
  - **Tabla nueva `import_apply_job` (migración 0024), aparte del lote.** La aplicación tiene el lote bloqueado en su transacción, así que el progreso no podía escribirse en el lote: se escribe en el trabajo, fuera de la transacción, después de cada bloque.
  - **`SUCCEEDED` se escribe dentro de la transacción de la aplicación.** Si el proceso muere antes del commit, el trabajo no queda terminado con el lote sin aplicar, ni al revés.
  - **El ensayo.** Antes de encolar, las comprobaciones del lote corren en una transacción que se deshace. Lo que el lote no cumple sigue siendo un **409 en la respuesta**: con errores, ya aplicado, o ubicaciones, marcas o categorías sin aceptar. No se crea trabajo.
  - **Un solo trabajo en curso por lote.** Lo garantiza un índice único parcial en la base; el segundo pedido recibe 409 `IMPORT_BATCH_APPLYING`.
  - **Una falla** deja el trabajo en `FAILED` con un mensaje propio («No se pudo aplicar el lote: no se cargó nada. Vuelve a intentarlo.»). El detalle interno va al log, nunca a la respuesta. Una falla conocida (un 409 que cambió entre el ensayo y la aplicación) queda con su propio código y mensaje.
  - **Un trabajo huérfano** (en curso en la base, pero sin correr en este proceso: se reinició el servidor) se da por interrumpido (`IMPORT_APPLY_INTERRUPTED`) al consultarlo o al volver a pedirlo, y no bloquea otro intento.
- **Lo que hay que revisar:**
  - **La detección de huérfanos supone una sola instancia de la API**, como el piloto. Con dos instancias, una daría por interrumpido el trabajo que corre en la otra. Escalar a varias instancias pide otro mecanismo (latido del trabajo o cola).
  - **Al apagar, la API espera a que terminen los trabajos en curso** (`onModuleDestroy`): con 50.000 filas, hasta un par de minutos. Un apagado forzado lo corta, y queda como huérfano.
  - **El ensayo hace todas las lecturas de la aplicación antes del 202.** Con 50.000 filas tardó 0,6 s, llamando al servicio y no por HTTP (ver la medición).
- **Dónde leer:** `requestApply`, `applyStatus`, `failOrphans`, `runApplyJob` y `prepareApply` en `apps/api/src/modules/catalog-import/internal/import-batch.service.ts`; `packages/db/migrations/0024_import_apply_job.sql`.
- **Lo que lo prueba:** `import-apply-job.int.test.ts`:
  - 202 y resultado final, con el saldo igual a la suma de movimientos;
  - el progreso a mitad y el 409 al segundo pedido;
  - una falla sin nada escrito, sin filtrar el mensaje interno, y el reintento;
  - el 409 en el acto sin trabajo;
  - el trabajo huérfano;
  - los permisos.
- **Mutaciones que lo cubren:** J-01 a J-10.

### 2. Riesgo medio: la pantalla de importación consulta el progreso

- **Qué hace:** después de pedir la aplicación, consulta cada segundo y muestra «Aplicando el lote: X de Y filas.» con una barra de progreso.
  - Al terminar bien, muestra el conteo y vuelve a leer el lote y el historial.
  - Si falla, muestra el mensaje del trabajo y deja volver a aplicar.
  - Al abrir un lote que se está aplicando, retoma el progreso sin volver a pedirlo.
  - Aplicar queda deshabilitado mientras el trabajo está en curso.
- **Lo que hay que revisar:** si el último intento de un lote había fallado, al abrir el lote se ve ese mensaje hasta que se vuelve a aplicar.
- **Mutaciones:** W-30 a W-34.

### 3. Riesgo medio: la carrera de carga en la configuración, corregida

- **Qué pasaba:** cada formulario de configuración carga su valor al montar. Si la carga llegaba después de que el usuario escribió, pisaba lo escrito, y se guardaba un valor que nadie escribió.
- **El arreglo:** un campo que el usuario ya editó no se toca al cargar; lo que no editó sí toma el valor cargado. Vale para:
  - el margen global;
  - el interruptor;
  - IVA e IT;
  - los márgenes por categoría (estos no se pueden editar antes de la carga, pero la regla es la misma).
- **Lo que lo prueba:** un test que retiene la carga, escribe, la suelta y comprueba que se guarda lo escrito. Fallaba sin el arreglo («expected '20' to be '25'»).
  - El E2E de configuración ya no espera la red quieta: ahora ejercita el arreglo.
- **Mutaciones:** W-35 (la carga pisa lo editado) y W-36 (la carga no inicializa lo no editado), las dos muertas.

### 4. Riesgo medio: la reversión con 50.000 filas

- **Lo medido:** revertir el lote de 50.000 filas tardó **413,2 s** (6,9 minutos). La estimación previa era de unos 40 minutos; el costo es de unos 8 ms por fila.
- **Qué comprueba la medición:**
  - anula 50.000 stocks iniciales y descontinúa 50.000 productos;
  - el saldo sigue siendo igual a la suma de movimientos;
  - los productos del lote quedan en cero unidades.
- **Por qué es un riesgo:**
  - **La reversión sigue siendo síncrona.** `POST /importaciones/:id/revertir` mantiene la petición abierta casi 7 minutos.
    - Un proxy con el tiempo de espera por defecto (60 s en nginx) cortaría la respuesta mientras la transacción sigue corriendo en el servidor.
    - El ADMIN vería un error, aunque la reversión termine bien. Si vuelve a intentarlo, recibe 409 `IMPORT_BATCH_NOT_APPLIED`, sin ningún daño, pero confunde.
  - **Es una sola transacción, fila por fila** (`cancelMovement` por cada movimiento). Durante esos 7 minutos tiene tomados los cerrojos de costo de los productos del lote:
    - una venta o un ajuste de esos productos espera;
    - los demás productos no se ven afectados.
- **Lo que no se hizo:** pasar la reversión al mismo mecanismo de segundo plano, o anular en bloque como la aplicación. No estaba pedido. Queda como propuesta (ver «Lo que no se verificó»).
- **Dónde leer:** `revert` en `import-batch.service.ts` y la medición en `import-performance.int.test.ts`.

### 5. Riesgo bajo: la integración en `integracion/piloto`

- `perf/importador-bloques` entró en `integracion/piloto` con un merge sin fast-forward (`a70f6cf`), como las integraciones anteriores. El árbol es idéntico a `971e478`.
- La regresión sobre `a70f6cf`:
  - **Primer intento, inválido:** Docker estaba caído y las suites de integración no tuvieron base.
  - **Segunda corrida:** seis archivos de integración fallaron por tiempo de espera de los hooks, mientras mis mutaciones usaban Docker al mismo tiempo. Corridos solos, pasan los seis (31 tests).

  | Paso | Resultado |
  |---|---|
  | typecheck, lint y formato | Sin errores |
  | Unitarios web | 379 de 379 |
  | Unitarios API | 417 de 417 |
  | Integración de la base | 76 de 76 |
  | Integración API | 320 pasan; las 2 mediciones se saltan |
  | Build | Sin errores |
  | E2E | 19 de 19 |

### 6. Lo que no se verificó

- **Sin CI ni push.**
- **La reversión en segundo plano o por bloques no está hecha** (sección 4). Con lotes grandes conviene hacerla antes del piloto.
- **Después del arreglo del barrido (`4099695`) no se repitió la regresión completa.** Se corrieron:
  - el archivo del barrido (4 de 4);
  - las 8 mutaciones corregidas.

  El arreglo solo toca un test y el script de mutaciones.
- **La API con varias instancias** (sección 1).
- **La medición se hizo llamando al servicio, no por HTTP.** Para el 202 cuenta el tiempo del ensayo, que es lo que espera la respuesta.
- **La PC está al límite** (poca RAM libre, Docker que se cae): los tiempos sirven como orden de magnitud.

## Medición con 50.000 filas

Corrida con `SISREP_PERF=1` sobre `2b6673a`, sola (sin otras cargas de Docker al mismo tiempo):

| Paso | Tiempo | Referencia |
|---|---|---|
| Borrador (lectura, validación en seco y guardado), 4,4 MB | 13,4 s | — |
| Aplicación: hasta el 202 (ensayo y trabajo encolado) | 0,6 s | — |
| Aplicación: hasta `SUCCEEDED` | 93,7 s | Umbral: 180 s. MW-19 midió 94,3 s de forma síncrona |
| Reversión | 413,2 s | Estimado: unos 40 minutos. Sin umbral |

- La línea del log: `MEDICION importador: 50000 filas, 4.4 MB; borrador 13.4 s; aplicación: 202 en 0.6 s, terminada en 93.7 s; reversión 413.2 s`.
- El segundo plano no cambió el tiempo de la aplicación: 93,7 s contra 94,3 s.

## Mutaciones

Las nuevas son 17. Se corrieron con `node scripts/mutations.mjs`, desde `apps/api`:

| Grupo | IDs | Resultado |
|---|---|---|
| Aplicación en segundo plano | J-01 a J-10 | 10 de 10 muertas |
| Pantalla de importación | W-30 a W-34 | 5 de 5 muertas |
| Carrera de la configuración | W-35 y W-36 | 2 de 2 muertas |

Al terminar, el árbol quedó limpio.

**La primera corrida tuvo dos problemas.** Se corrigieron en `4099695` y se volvieron a correr las afectadas:

- **IDs repetidos.** Las mutaciones web nuevas usaban W-23 a W-29, ya tomados por mutaciones anteriores que citan otros informes. El script corrió las dos versiones de cada ID. Ahora son W-30 a W-36, y las anteriores no cambiaron.
- **J-10 sobrevivía.** Estaba asignada a la suite del trabajo, que no comprueba el permiso de la ruta. Ahora corre en `route-table` y muere.
- **W-34 (antes W-29) no se aplicaba.** El ancla tenía el formato previo a prettier. Ahora se aplica y muere.

## Regresión completa en serie sobre `C:\w9`

`regression-full.sh` sobre `2b6673a`, en serie:

| Paso | Resultado |
|---|---|
| typecheck, lint y formato | Sin errores |
| Unitarios web | 382 de 382 |
| Unitarios API | 417 de 417 |
| Integración de la base | 76 de 76 |
| Integración API | 326 pasan, 1 falla, las 2 mediciones se saltan |
| Build | Sin errores |
| E2E | 19 de 19, con el de importación ya por la consulta del progreso |

**La falla era real, no de carga del equipo.** El barrido B6-14 (`sensitive-dynamic.int.test.ts`) exige un dato sembrado por cada ruta GET con parámetro, y faltaba el de la ruta nueva `importaciones/:id/aplicacion`. Se agregó en `4099695` y el archivo pasa 4 de 4. El vendedor recibe 403 en esa ruta. El resumen del trabajo no trae claves de costo ni de margen.

## Commits

| Commit | Rama | Qué |
|---|---|---|
| `a70f6cf` | `integracion/piloto` | Merge de `perf/importador-bloques` |
| `f09a1c5` | `feat/importador-segundo-plano` | La carga de la configuración no pisa lo editado (W-35, W-36) |
| `0db93bf` | `feat/importador-segundo-plano` | Aplicar en segundo plano: 202, `import_apply_job` (0024), estado y progreso, pantalla (J-01 a J-10, W-30 a W-34) |
| `2b6673a` | `feat/importador-segundo-plano` | La medición aplica por el trabajo y mide la reversión |
| `4099695` | `feat/importador-segundo-plano` | El barrido visita la ruta nueva; IDs de mutación sin choques |
| (este) | `feat/importador-segundo-plano` | Este informe y MW-20 |

- **`feat/importador-segundo-plano` no está integrada en `integracion/piloto`.**
- No se hizo push de ninguna rama.
