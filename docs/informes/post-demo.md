# Informe: Dockerfile, anular y devolver, compatibilidad por vehículo y autor de la venta autorizada

Fecha: 2026-11-26. Rama `feat/post-demo` (worktree `C:\w12`), desde `42fb9c4`. Sin push, sin PR, sin `--no-verify`, sin reescribir historia y sin fusionar.

## Resultado en una línea

- **Dockerfile:** sin `COPY --chown`, con dependencias de producción solamente y caché de pnpm.
  - Build en frío: de 90 a 15 minutos en la PC del ensayo.
  - Solo cambios de código: de 290 a 137 s.
  - Imágenes: API de 627 a 347 MB; `migrate` de 550 a 272 MB.
- **«Anular o devolver»:** pantalla nueva, con permisos, motivo, forma de reintegro, confirmación, tests, E2E y axe.
- **Compatibilidad por vehículo:**
  - se importa desde la hoja Compatibilidad de la plantilla;
  - «corolla 2010 filtro aceite» encuentra los filtros del Corolla 2008-2013.
  - Es un **[SUPUESTO]** autorizado por el responsable, sin confirmación del dueño.
- **Venta autorizada:** una venta convertida desde una cotización queda a nombre de quien la armó; quien la convierte figura como sesión y como autorizador.
- **Pruebas:**
  - regresión completa en serie: todo pasa salvo un test de la tabla de rutas, que se corrigió (§6);
  - 12 mutaciones nuevas, todas mueren.

## Guía de lectura por riesgo

De mayor a menor: lo que cambia datos o reglas en producción, después lo que cambia pantallas, al final lo que no se verificó.

### 1. Riesgo alto: compatibilidad por vehículo (PD-14, PD-15) — un supuesto que el dueño no confirmó

- **Qué cambió en el importador** (`catalog-import/internal/compatibility-rows.ts` y `import-batch.service.ts`):
  - la hoja Compatibilidad se valida;
  - cada vehículo válido queda en la fila de su producto;
  - el lote lista los vehículos nuevos (migración **0026**, columna `new_vehicles`);
  - aplicar exige aceptarlos, como las marcas: si no, 409 `IMPORT_NEW_VEHICLES_NOT_ACCEPTED`;
  - aplicar vincula los productos creados en `product_compatibility`.
- **El rango de años es la `generation` del vehículo.** Así no cambia la clave natural de `vehicle`, que no incluye años: dos rangos del mismo modelo son dos vehículos.
- **Reemplaza Q-4** («no crea vehículos»). Q-4 dejaba la hoja sin efecto, porque no hay otra forma de crear vehículos.
- **Qué cambió en el buscador** (`catalog/internal/search.service.ts`):
  - sin `vehicleId`, reconoce un modelo conocido entero en el texto, más su marca y un año de 4 cifras;
  - quita esas palabras del texto;
  - filtra por compatibilidad dentro del rango;
  - la respuesta trae `detectedVehicle`, y la pantalla lo muestra con «Compatible» en cada resultado.
- **Qué revisar:**
  - si el dueño quiere motor o versión (pregunta 7 del guion): habría que cambiar la estructura;
  - si una palabra común coincide con un modelo: se filtraría por compatibilidad sin que el vendedor lo pida. El aviso «Vehículo: …» lo hace visible;
  - el costo de rendimiento: una consulta más sobre `vehicle` por búsqueda.
- **Pruebas:**
  - unitarias: `compatibility-rows.test.ts`, `search-vehicle.test.ts`, `demo-file.test.ts`;
  - integración: `import-batch.int.test.ts`, `catalog-search.int.test.ts`, `seed-demo.int.test.ts`;
  - pantalla: búsqueda e importación;
  - mutaciones C-M23, C-M24, C-M25, S-09, S-10 y S-11.
- **No se midió el p95 del buscador** con vehículos en el texto. La prueba de rendimiento existente mide la clase «vehículo» con `vehicleId`, no con detección.

### 2. Riesgo alto: autor de una venta convertida (PD-12)

- **Qué cambió:** `QuotesService.convert` pasa a `SalesService.complete` el vendedor de la cotización.
  - `seller_user_id` es quien la armó;
  - `session_user_id` y `authorized_by_user_id` son quien la convierte.
  - Sin migración: las columnas ya existían.
- **Qué revisar:** también vale cuando la cotización se convierte en otra sucursal del mismo usuario. El reporte del día y cualquier comisión futura la cuentan para quien cotizó.
- **Pruebas:**
  - `sales.service.test.ts` (2);
  - `sales.postgres.int.test.ts`;
  - el E2E lo comprueba en la base;
  - mutaciones B-M22 y B-M23.

### 3. Riesgo medio: imágenes de Docker (PD-16)

- **Qué cambió** (`apps/api/Dockerfile`, `packages/db/Dockerfile`):
  - una etapa `prod-deps` con `pnpm install --prod`;
  - la imagen final copia esas dependencias y los `dist/` (y en `migrate`, `migrations/`), sin `--chown`;
  - el almacén de pnpm va en una caché de BuildKit compartida (`sisrep-pnpm-store`).
- **Por qué es seguro:** la API corre como `node` y no escribe en `/app` (verificado: no hay escrituras a disco fuera de los tests). Lee `common-passwords.txt`, que `copy-assets` deja en `dist/`.
- **Probado:** con las imágenes nuevas, `docker compose up` arranca, `migrate` aplica hasta 0026, `/health/ready` responde «up» y `seed:demo` corre completo.
- **Qué revisar:** si algún comando del README que corre dentro del contenedor necesita una dependencia de desarrollo. Los de `dist/cli/` usan solo dependencias de producción.

### 4. Riesgo medio: pantalla «Anular o devolver» (PD-13)

- **API:** `GET /ventas?numero=` (`venta.crear` en la sucursal de la venta, igual que `GET /ventas/:id`).
- **Pantalla:**
  - busca por número;
  - muestra líneas, lo devuelto y las devoluciones;
  - **Devolver**: una línea por vez, con cantidad, forma de reintegro (por defecto, la del pago) y motivo. Repone en la sucursal de la venta y en la ubicación de esa línea;
  - **Anular**: motivo y un diálogo de confirmación.
  - Cada formulario aparece solo con su permiso. Las reglas (lo ya anulado, más de lo vendido, la ubicación) las sigue haciendo cumplir la API.
- **Pruebas:**
  - `ReversalScreen.test.tsx` (6) y reglas de menú;
  - el E2E del mostrador: devolución con reintegro QR y anulación con confirmación, axe en las dos (con el diálogo abierto);
  - mutaciones W-41, W-42, W-43 y B-M24.

### 5. Riesgo bajo

- Guion de la demo actualizado: pasos 1, 3 y 8, brechas y preguntas 3, 6 y 7.
- Los dos Excel de la demo traen ahora la hoja Compatibilidad: el de errores, con cuatro errores a propósito en esa hoja; el corregido, con 11 vehículos.
- El seed de demostración vincula los 40 productos con 8 vehículos.
- README: tiempos del build.

## 1. Dockerfile: medición

En la PC del ensayo (8 GB, Docker Desktop con WSL2, disco lento, red lenta: hubo peticiones al registro de npm de 40 a 158 s):

| Corrida | Antes | Después |
|---|---|---|
| Primer build, sin nada en caché | 90 min (`a319dca`, clon limpio). 33 min en `COPY --chown`, más 2,5 min de `unpacking` | 22 min sin caché de BuildKit; **15 min** (914 s) con ella |
| `--no-cache` con el almacén de pnpm lleno (como cambiar el lockfile) | — | 15 min (923 s) |
| Solo cambia código de la API | 290 s | **137 s** |
| Tamaño de la imagen de la API | 627 MB | 347 MB |
| Tamaño de la imagen `migrate` | 550 MB | 272 MB |

- **Ya no hay capas `COPY` lentas.** El primer build lo dominan los cuatro `pnpm install` (dos por imagen, de 850 a 960 s cada uno, en paralelo).
- **Con la caché, ningún paquete se descarga** («reused 317, downloaded 0»). Aun así el `--no-cache` tarda lo mismo: en este disco el cuello está en copiar del almacén a `node_modules`, no en la red. En una PC con disco rápido o red lenta, la caché debería pesar más. No lo pude medir.

## 2. Supuestos nuevos

Todos están en `docs/decisiones-piloto.md`:
- **PD-12:** autor de la venta convertida.
- **PD-13:** pantalla «Anular o devolver».
- **PD-14:** hoja Compatibilidad. Reemplaza Q-4, y las filas Q-4 de ese archivo y de `docs/plan-importador.md` lo dicen.
- **PD-15:** vehículo en el texto de búsqueda.
- **PD-16:** imágenes de Docker.

## 3. Commits

| Commit | Bloque |
|---|---|
| `4b1360b` | La venta convertida queda a nombre de quien armó la cotización (PD-12, B-M22, B-M23) |
| `d1115e5` | Imágenes de Docker (PD-16) |
| `b1b6ca8` | Pantalla «Anular o devolver» y `GET /ventas?numero=` (PD-13) |
| `92d751a` | La tabla de rutas declara `GET /ventas` (lo encontró la regresión) |
| `aa3608c` | Compatibilidad: hoja del importador, migración 0026, buscador, pantallas, seed, Excel de la demo y las mutaciones nuevas (PD-14, PD-15) |
| (este commit) | Guion de la demo, decisiones PD-12 a PD-16 y este informe |

## 4. Mutaciones nuevas

Cada una se corrió sola sobre su suite; todas mueren por comportamiento.

| ID | Regla mutada | Suite | Primer test que falla |
|---|---|---|---|
| B-M22 | La venta convertida vuelve a quedar a nombre de quien la convierte | `sales` | `sales.service.test.ts` > bajo el margen: el ADMIN convierte… |
| B-M23 | La venta ignora el autor que le pasa la conversión | `sales` | ídem |
| B-M24 | Buscar una venta por número no pide `venta.crear` en su sucursal | `sales` | `sales.service.test.ts` > venta por número |
| C-M23 | Un código de Compatibilidad que tienen varios productos se asigna al primero | `importer-compat` | `compatibility-rows.test.ts` > rechaza… ambiguo |
| C-M24 | Aplicar crea vehículos nuevos sin aceptarlos | `int-import` | `import-batch.int.test.ts` > compatibilidad |
| C-M25 | Aplicar no vincula los productos con sus vehículos | `int-import` | ídem |
| S-09 | La búsqueda con vehículo ignora el año | `int-search` | `catalog-search.int.test.ts` > vehículo en el texto |
| S-10 | La búsqueda no reconoce el vehículo en el texto | `int-search` | ídem |
| S-11 | El modelo queda en el texto que se busca en el nombre | `catalog` | `search-vehicle.test.ts` |
| W-41 | La devolución manda la ubicación de la primera línea | `web` | `ReversalScreen.test.tsx` > devolver |
| W-42 | Anular sin pasar por la confirmación | `web` | `ReversalScreen.test.tsx` > anular |
| W-43 | «Anular o devolver» aparece sin `venta.anular` ni `venta.devolver` | `web` | `rules.test.ts` |

Dos anclajes existentes cambiaron por el código nuevo y se ajustaron sin cambiar la regla que mutan: S-05 (`offset === 0 && !onlyVehicle`) e IM-07, que ahora tiene más contexto para no coincidir con el bloque igual de los vehículos. Los 226 anclajes se comprobaron.

## 5. Qué NO pude verificar

- **El p95 del buscador con un vehículo en el texto**, sobre 50.000 productos.
- **El build en otra PC**, con disco rápido o red lenta. Solo esta.
- **Con el dueño:**
  - la estructura del vehículo (PD-14) y la regla de detección (PD-15);
  - devoluciones en otra sucursal que la de la venta. La pantalla devuelve siempre en la de la venta; la API admite otra.
- **El CI en GitHub:** no hubo push.

## 6. Regresión completa en serie

Sobre `aa3608c` (más este informe y las decisiones, sin commitear entonces):

| Paso | Resultado | Duración |
|---|---|---|
| typecheck, lint, format | sin errores | 40 s |
| Web, unitarios | 399 de 399 (38 archivos) | 22 s |
| API, unitarios | 431 de 432: falló `route-table.test.ts` | 37 s |
| Base, integración | 76 de 76 | 4 min |
| API, integración, en serie | 343 pasan y 2 omitidos | 37 min |
| Build | sin errores | 10 s |
| E2E contra la API real | 19 de 19, con la devolución, la anulación y axe nuevos | 8 min |

**La falla era real y es mía.** La ruta nueva `GET /ventas` (`b1b6ca8`) no estaba declarada en la tabla que fija el permiso de cada ruta. El permiso ya era `venta.crear`; faltaba la declaración. `92d751a` la agrega, y la suite unitaria de la API pasa entera: 432 de 432. No repetí el resto de la regresión después de ese cambio: solo tocó un test.

Al terminar no queda ningún contenedor de esta sesión corriendo. Los stacks de prueba (`sisrep-post`) se apagaron con `down -v`, que borra solo su volumen. El proyecto `sisrep` del usuario y su volumen no se tocaron.
