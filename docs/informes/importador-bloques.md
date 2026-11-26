# Informe: aplicación del lote por bloques, E2E de importación y corrida completa de mutaciones

Rama `perf/importador-bloques` en `C:\w8`, creada desde `integracion/piloto` (`7dc2729`). Fechas: 2026-11-23 y 2026-11-24. Sin push y sin `--no-verify`.

## Resultado en una línea

Aplicar 50.000 filas baja de **2.612,7 s a 94,3 s**. Sigue siendo una sola transacción, y el saldo sigue siendo la suma de los movimientos.

## Guía de lectura por riesgo

El orden va de mayor a menor riesgo:
- primero, lo que escribe stock y costo sin pasar por el camino de siempre;
- después, lo que no cambió y sigue lento;
- al final, lo que no se verificó.

### 1. Riesgo alto: hay un segundo camino que escribe stock y costo

- **Qué cambió:** el importador ya no llama a `recordMovement` fila por fila. `StockService.recordInitialStock` escribe por bloques de 1.000:
  - la fila de costo, con el costo de la entrada como promedio;
  - el movimiento `INITIAL_STOCK`;
  - el historial de costo, con saldo anterior 0.

  El saldo lo sigue llevando el trigger del kardex (`stock_movement_apply`), fila por fila, como siempre.
- **Por qué es seguro:**
  - Solo acepta productos **sin historia en la sucursal**. Si ya hay fila de costo, o el mismo producto viene dos veces, rechaza con 409 `INITIAL_STOCK_NOT_NEW`. Todo movimiento por `recordMovement` crea antes esa fila, así que no hace falta otra consulta.
  - El promedio lo calcula la misma función (`weightedAverageCost`).
  - La ubicación tiene que ser la que el producto ya tiene en la sucursal (`LOCATION_MISMATCH`).
  - La cantidad tiene que ser mayor que 0 (`INVALID_QUANTITY`).
- **Lo que lo prueba:** un test compara, columna por columna, lo que deja el lote con lo que deja el camino de a uno (`createIn` más `recordMovement`) para los mismos datos:
  - promedio;
  - historial (anterior, nuevo, cantidad, costo, saldo anterior, movimiento al que apunta);
  - ubicación del movimiento y la asignada;
  - saldo igual a la suma de movimientos.
- **Lo que hay que revisar:**
  - Si alguien cambia la valoración en `recordMovement` (por ejemplo, el redondeo del promedio), el camino en bloque no se entera. El test de equivalencia es lo que lo va a avisar.
  - `recordInitialStock` es público en el módulo de inventario: hoy solo lo usa el importador.
- **Dónde leer:**
  - `recordInitialStock` en `apps/api/src/modules/inventory/internal/stock.service.ts`
  - `import-bulk.int.test.ts`
- **Mutaciones que lo cubren:** BQ-02 a BQ-06, todas muertas.

### 2. Riesgo alto: el alta de productos en bloque

- **Qué hace:** `ProductsService.createManyIn` hace lo mismo que `createIn`, sin auditoría ni margen (como ya pasaba en el importador):
  - valida una vez las marcas, las categorías y los atributos obligatorios de cada categoría;
  - crea las zonas que falten y rechaza la de tránsito;
  - inserta productos, códigos y ubicaciones por bloques.
- **Los ids:** se piden a la base (`uuid_generate_v7`) antes de insertar, así el orden de las filas no depende del `RETURNING`. Los triggers del SKU y del código interno siguen siendo de fila.
- **Qué se comprueba:**
  - Cada fila del lote queda con su producto (`import_batch_row.product_id`, una sola sentencia por bloque) y en el orden del archivo.
  - Una categoría con un atributo obligatorio sigue rechazando el lote (422), como el alta de a uno.
- **Mutaciones que lo cubren:** BQ-01, BQ-07, BQ-08 y BQ-09.

### 3. Riesgo alto: todo o nada sigue siendo todo o nada

- **Cómo está:** los bloques van dentro de la misma transacción. Un bloque que falla deshace también los anteriores.
- **Lo que lo prueba:** dos tests.
  - Con bloques de 2 y una falla provocada en el segundo, no queda ni el producto, ni la ubicación, ni el movimiento, ni la fila del lote con producto. Después, el mismo lote se aplica entero.
  - El test que ya existía de la falla a mitad ahora usa bloques de 1.
- **El tamaño del bloque:** es `IMPORT_APPLY_CHUNK = 1000`. Los tests lo bajan con `applyChunkSize`.

### 4. Riesgo medio: lo que sigue lento o largo

- **Aplicar 50.000 filas por HTTP tarda unos 94 s.** Un proxy con corte a 60 s cortaría la respuesta aunque el lote se aplique en el servidor: la pantalla mostraría un error con el lote aplicado. Recargar el historial lo muestra bien.
  - Se eligió la primera opción del pedido: bloques dentro de la misma transacción, sin segundo plano.
  - Si el despliegue tiene un proxy con corte bajo, hay que subirlo para esa ruta, o pasar a segundo plano.
- **La reversión sigue siendo de a una fila:** anula cada movimiento con `cancelMovement`.
  - Con un lote de 50.000 filas tardaría del orden de lo que tardaba la aplicación antes (unos 40 minutos).
  - No se midió ni se cambió, porque no estaba pedido.
- **El borrador:** 16,7 s, sin cambios.

### 5. Riesgo bajo: E2E de la pantalla de importación

`apps/web/e2e/import.spec.ts` recorre la pantalla contra la API real. Pasa axe en cada estado:
- la plantilla se descarga, con su nombre, y es un xlsx;
- un archivo con una fila en USD muestra la incidencia en la fila 3, columna Moneda, y no ofrece aplicar;
- uno válido se acepta (ubicación, marca, categoría) y se aplica;
- después se revierte con motivo y confirmación.

### 6. Riesgo medio: una carrera en la pantalla de configuración (no corregida)

- **Qué pasa:** la regresión completa hizo fallar el E2E de configuración, dos veces seguidas. No es un fallo de esta rama: la web no cambió acá, salvo el E2E nuevo.
- **La causa:** cada formulario de `ConfigScreen` carga su valor al montar. Si la carga llega después de que alguien ya escribió, pisa lo escrito. En el E2E se escribía 25 %, la carga lo vaciaba y se guardaba «Sin margen global».
- **Lo que se hizo:** el E2E espera a que la red quede quieta antes de escribir. Con eso pasan los 19 E2E.
- **Lo que falta:** en la pantalla real, un ADMIN con red lenta puede perder lo que escribió en un formulario de configuración y guardar otro valor. Corregirlo en la pantalla queda como trabajo aparte.

### 7. Lo que no se verificó

- **Sin CI ni push.**
- **La medición se hizo llamando al servicio, no por HTTP.**
- **La PC está al límite** (poca RAM libre, Docker inestable): los tiempos sirven como orden de magnitud.
- **El umbral de 180 s** está en el test de medición, que solo corre con `SISREP_PERF=1`.

## Medición con 50.000 filas

| Paso | Antes (`7dc2729`) | Ahora |
|---|---|---|
| Borrador | 16,6 s | 16,7 s |
| Aplicación | 2.612,7 s | **94,3 s** |

Archivo CSV de 4,4 MB: 40 marcas, 25 categorías y 200 ubicaciones nuevas. Al final, el saldo de la sucursal es igual a la suma de sus movimientos.

## Mutaciones

Corrida completa de las 181 mutaciones del script, en serie:
- **176 muertas.**
- **4 sobreviven por diseño**, marcadas así en el script:
  - A-M12;
  - C-M20, defensa en profundidad: la ruta ya pide `precio.editar`;
  - CC-06;
  - IE-05.
- **1 retirada** desde antes: B-M12.

Las 9 nuevas (BQ-01 a BQ-09) murieron todas.

La corrida se cortó una vez, a las 90 mutaciones, porque se cayó Docker. El archivo que quedó mutado se restauró con `git checkout` y se corrieron solo las 91 restantes.

En esa segunda parte, cinco no corrieron bien. Cuatro eran anclas que el cambio dejó viejas; se corrigieron y las cinco se volvieron a correr:

| ID | Qué pasó | Qué se hizo | Resultado |
|---|---|---|---|
| C-M06 | 2 coincidencias: el alta en bloque también valida la sucursal | Ancla con el `inArray` del alta de a uno | Muerta |
| IM-03 | 0 coincidencias: ya no hay `recordMovement` por fila | Apunta al filtro de filas con cantidad | Muerta |
| IM-04 | 0 coincidencias, por lo mismo | Filtro `>= 0`: la cantidad 0 llega a `recordInitialStock` | Muerta |
| IM-05 | 0 coincidencias: el alta en bloque no tiene auditoría por producto que mutar | Ahora cubre la auditoría única del lote (`import.applied`) | Muerta |
| BQ-06 | Error de carga del test, pasajero | Ninguno | Muerta al repetir |

## Regresión completa en serie

Sobre `744555c`, con el árbol limpio:

| Paso | Resultado |
|---|---|
| typecheck, lint y formato | Sin errores |
| Unitarios web | 379 de 379 (37 archivos) |
| Unitarios API | 417 de 417 (43 archivos) |
| Integración de la base | 76 de 76 (8 archivos) |
| Integración API | 320 pasan y 2 se saltan (37 archivos). Los saltados son las mediciones, que piden `SISREP_PERF=1` |
| Build | Sin errores |
| E2E | 18 de 19: falla el de configuración (sección 6) |

Después del arreglo del E2E (`8575108`), la corrida completa de E2E da **19 de 19**.

## Commits

Sobre `integracion/piloto` (`7dc2729`), en orden:

| Commit | Qué hace |
|---|---|
| `1d3db79` | Aplicación por bloques: `createManyIn`, `recordInitialStock` y el lazo del importador. Tests de equivalencia, todo o nada y medición |
| `5617cca` | E2E de la pantalla de importación con axe |
| `b30699a` | El E2E comprueba que el lote está en la lista antes de elegirlo (arreglo de lint) |
| `744555c` | Mutaciones BQ-01 a BQ-09 y simplificación de `recordInitialStock` |
| `8575108` | Anclas de C-M06 e IM-03 a IM-05; el E2E de configuración espera la carga |
| (este) | Este informe y la fila MW-19 de `docs/decisiones-piloto.md` |

La rama no está fusionada en `integracion/piloto` ni en `main`. No se hizo push.
