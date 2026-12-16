# Plan de tareas: importador de productos

Sin código. Detalla `docs/diseno-importador.md`, ADR-027 y la plantilla `docs/plantillas/plantilla-productos.xlsx` (en `main` desde #55, con la moneda fija en BOB desde #62), sin agregar alcance. Cada tarea cabe en **medio día o menos** (0,5 días-persona, dp) y termina en algo que se puede comprobar.

**Regla de trabajo:** una tarea, un commit, con sus tests en verde. Una tarea que supere el tope se parte antes de seguir. Los tests no llevan contraseñas, tokens ni llaves literales (`CLAUDE.md` §8). El dinero es `numeric`, nunca float.

## 1. Condiciones para empezar

| Condición | Estado al 2026-11-14 | Bloquea |
|---|---|---|
| Plan aprobado | Pendiente | Todo |
| SKU generado si falta | **Confirmado** por el dueño (decisión 13 de `docs/decisiones-piloto.md`). El formato `SIS-0000001` no está confirmado | IMP-21 solo en el formato; la regla ya está en la migración 0013 |
| Productos parecidos | Confirmado que se muestran cuando no hay exactos (decisión 15). Falta si se ocultan cuando hay 20 o más exactos (ADR-027 §8) | Nada del importador; sí el endpoint del buscador |
| Compatibilidad de vehículos | **Sin confirmar** (`CLAUDE.md` §2 y P-1 de `docs/decisiones-piloto.md`: no se sabe dónde están los datos) | Bloques C3, D3 e IMP-22 |
| Ubicaciones, kardex y `INVENTARIO_INICIAL` (HITO 5) | Sin construir. Además, R-4 y el ADR-033 propuesto cambian la ubicación plana por una jerarquía | Bloques D4 y F |
| Tipo de cambio (decisión 6, ADR-032 propuesto) | Sin construir; el piloto mínimo deja el USD fuera | IMP-16 |

**No se escribe código del importador ni sus endpoints hasta que el dueño confirme compatibilidad, SKU y parciales** (instrucción del responsable del proyecto, 2026-11-14). Con esas respuestas, y mientras el HITO 5 y el tipo de cambio sigan abiertos, se pueden hacer los bloques A (IMP-03 espera Q-6), B, C1, C2, C4, D1, D2 y D5.

## 2. Preguntas que el plan no resuelve

Cada una tiene un [SUPUESTO] para poder estimar. Ninguna se implementa sin respuesta. También quedan en "Preguntas abiertas" de `PLAN.md`.

| # | Pregunta | Por qué aparece | [SUPUESTO] |
|---|---|---|---|
| Q-1 | La plantilla no tiene columna de sucursal. ¿A qué sucursal entra el stock? | Columnas A–L de la hoja `Productos` | **Decidido [SUPUESTO del responsable, 2026-11-16]:** la sucursal del lote se define por configuración, sin columna en la plantilla. El piloto abre con una sucursal, la central. (Antes: el usuario elegía la sucursal al subir) |
| Q-2 | En la hoja `Compatibilidad`, el código puede ser interno, OEM o de proveedor, y un OEM se puede repetir entre productos (ADR-027 §2). ¿A qué producto se asigna? | Instrucción B36 de la plantilla | **Decidido [SUPUESTO del responsable, 2026-11-16]:** si un OEM aparece repetido, se rechaza la fila y se reporta, sin adivinar el producto. El mensaje pide usar el código interno |
| Q-3 | Una fila sin código interno, con un OEM o un código de proveedor que ya existe en la base: ¿es el mismo producto o uno nuevo? | El OEM no identifica un producto | Crea un producto nuevo con SKU generado y deja una advertencia de posible duplicado. **Propuesta pendiente (2026-11-16), igual al supuesto:** crear con SKU generado y marcarlo como posible duplicado en el reporte |
| Q-4 | ¿El importador crea vehículos que no reconoce? | `docs/diseno-importador.md` dice "advertencia, no error"; VEH-01 habla de altas por importación; la generación no viene en la plantilla (`PLAN.md`) | **Decidido [SUPUESTO del responsable, 2026-11-16], corregido el mismo día:** la estructura de vehículo es la existente, marca, modelo y año (decisión 26 de `docs/decisiones-piloto.md`, lectura sin confirmar). No los crea: si el vehículo no existe, se rechaza **solo esa compatibilidad**, el producto se conserva y el reporte lo dice. (Reemplaza el supuesto anterior del 2026-11-16, que rechazaba la fila entera) **Reemplazado el 2026-11-26 por PD-14 de `docs/decisiones-piloto.md`:** los vehículos nuevos se listan y se crean si se aceptan. |
| Q-5 | Excel guarda los decimales en binario: el costo 4,56 de la plantilla llega como `4.5599999999999996`. ¿Con cuántos decimales se guarda el costo unitario? | Celda J3 de la hoja `Productos` | **Decidido [SUPUESTO del responsable, 2026-11-16]:** se guarda con 4 decimales, mitad al par, y en pantalla se muestra con 2. CSV con punto decimal. **Propuesta rechazada (2026-11-16):** redondear a 2 decimales al importar y avisar |
| Q-6 | La reversión pide "permiso propio" y el catálogo de permisos no lo tiene | `packages/shared/src/permissions.ts` solo trae `importacion.ejecutar` | Clave nueva `importacion.revertir`, solo para el admin. **Propuesta pendiente (2026-11-16), igual al supuesto:** solo el ADMIN revierte un lote |
| Q-7 | La columna `Ubicación` es texto plano y R-4 propone sucursal → zona → estante → nivel | `docs/decisiones-piloto.md` R-4 y ADR-033 propuesto | **Decidido [SUPUESTO del responsable, 2026-11-16]:** la ubicación se importa como texto plano; la jerarquía de R-4 queda para la etapa 2. Falta decidir si un texto nuevo crea la ubicación o es error. (Antes: se comparaba con una ubicación existente) |
| Q-8 | ¿Qué unidad lleva un producto importado? | La plantilla no tiene columna de unidad y `product.unit_id` admite nulo | Sin unidad. **Propuesta pendiente (2026-11-16):** columna de unidad opcional, por defecto "unidad"; si se acepta, cambian la plantilla e IMP-05 |

## 3. Tareas

### A. Preparación

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| IMP-01 | ADR de la librería para leer xlsx y CSV | ADR propuesto con versión exacta que cumple la regla de 14 días, sin macros ni fórmulas ejecutadas, y con defensa contra archivos comprimidos maliciosos | — | 0,25 |
| IMP-02 | Migración del lote: `import_batch`, `import_batch_row` e `import_row_issue`, con estados `VALIDATED`, `WITH_ERRORS`, `APPLIED`, `REVERTED` | Migración generada con drizzle-kit, `docs/equivalencias-tablas.md` actualizado; un hash repetido por organización se rechaza; `app_rw` no borra lotes | IMP-01 | 0,5 |
| IMP-03 | Permiso para revertir (Q-6) en el catálogo de permisos, solo para el admin | Un test falla si un rol que no es admin lo tiene por defecto | Respuesta a Q-6 | 0,25 |

### B. Lectura del archivo

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| IMP-04 | Lector de xlsx y CSV con hash SHA-256 | Rechaza más de 20 MB o 50.000 filas, formato desconocido, archivo con macros y archivo protegido; cada caso con su mensaje. Los archivos de prueba se generan en el test | IMP-01 | 0,5 |
| IMP-05 | Encabezados | `Productos` con las 12 columnas de la plantilla, en orden; `Compatibilidad` opcional; `Instrucciones` y `Validación` se ignoran. Una columna renombrada o movida es error de archivo, no de fila | IMP-04 | 0,25 |
| IMP-06 | Normalización de celdas | Texto sin espacios sobrantes; celda con fórmula usa su valor; `4.5599999999999996` se guarda como 4,5600 (Q-5); fila vacía se salta; número de fila igual al de Excel | IMP-05 | 0,5 |

### C. Validación fila por fila, sin base de datos

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| IMP-07 | C1. Códigos, nombre y filas de ejemplo | Falta los tres códigos, falta el nombre, código interno repetido en el archivo (se marcan todas las filas que lo repiten) y fila `EJEMPLO`: error. OEM repetido: permitido. Los códigos se normalizan como ADR-027 §2 | IMP-06 | 0,5 |
| IMP-08 | C2. Ubicación, cantidad, costo y moneda | Mismos casos que la fórmula de la hoja `Validación` de la plantilla: sin ubicación, cantidad no entera o negativa, costo vacío o 0, moneda distinta de BOB (decisión 28 de `docs/decisiones-piloto.md`: la plantilla queda fija en BOB) | IMP-06 | 0,5 |
| IMP-09 | C3. Columna "Vehículos compatibles", separada por `;` | Los seis ejemplos de la plantilla (B27 a B32) dan lo documentado: `AAAA` y `AAAA-AAAA`, años entre 1900 y 2100, desde ≤ hasta; faltan comas y `;` final con el mismo mensaje que la plantilla | IMP-06, compatibilidad confirmada | 0,5 |
| IMP-10 | C3. Hoja `Compatibilidad` | El código se busca en los tres códigos del archivo; código ambiguo (Q-2) o inexistente: error. Se suma a la columna y un vehículo repetido cuenta una vez | IMP-09 | 0,5 |
| IMP-11 | C4. Reporte en memoria | Cada incidencia trae hoja, fila, campo, severidad (error o advertencia), código estable y mensaje en español; un archivo de 1.000 filas con 3 malas da exactamente 3 incidencias | IMP-07, IMP-08 | 0,25 |

### D. Validación en seco contra la base

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| IMP-12 | D1. Códigos contra la base | Código interno que ya existe como SKU o código INTERNAL: el producto existe y la fila no crea stock duplicado (se informa). OEM o proveedor ya existente sin código interno: advertencia de posible duplicado (Q-3) | IMP-11, IMP-02 | 0,5 |
| IMP-13 | D2. Marcas y categorías nuevas | El lote lista las que no existen, con cuántas filas usa cada una | IMP-11 | 0,25 |
| IMP-14 | D3. Vehículos contra `vehicle` | Marca y modelo normalizados y años dentro del rango: reconocido. No reconocido: advertencia, y esa compatibilidad no se carga (Q-4) | IMP-10, respuesta a Q-4 | 0,5 |
| IMP-15 | D4. Sucursal y ubicación | La sucursal elegida es del usuario (Q-1); la ubicación existe (Q-7); un producto que ya tiene otra ubicación en esa sucursal da error, porque cambiar de lugar es `REUBICACION` | HITO 5, respuestas a Q-1 y Q-7 | 0,5 |
| IMP-16 | D4. Moneda USD. **Etapa 2:** el piloto importa solo BOB (decisión 28 de `docs/decisiones-piloto.md`) | USD sin tipo de cambio vigente: error; con tipo de cambio, el lote guarda el importe y la tasa originales | Tipo de cambio construido (ADR-032) | 0,25 |
| IMP-17 | D5. Lote en seco | Crea el lote `VALIDATED` o `WITH_ERRORS` con sus filas e incidencias, por partes y sin una transacción larga; el mismo archivo otra vez se rechaza por hash. Se mide y se informa el tiempo con 50.000 filas | IMP-12, IMP-13 | 0,5 |

### E. Endpoints y reporte

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| IMP-18 | Subir y validar, ver el lote y su reporte paginado | Contrato OpenAPI; sin `importacion.ejecutar`: 403; sin `producto.ver_costo` no viajan costos (`@SensitiveFields`) | IMP-17, condiciones de §1 | 0,5 |
| IMP-19 | Descarga del reporte | El archivo trae las mismas incidencias que la pantalla; sin `producto.ver_costo` no trae columnas de costo | IMP-18 | 0,5 |

### F. Aplicación (depende del HITO 5)

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| IMP-20 | Resumen para confirmar | Productos nuevos y existentes, unidades de stock y total valorizado; el total solo con `producto.ver_costo`. Lote con errores: no se puede confirmar | IMP-18 | 0,25 |
| IMP-21 | Productos y códigos en una transacción | Fila sin código interno queda con SKU generado (migración 0013) y se encuentra por el buscador; marcas y categorías nuevas se crean solo si el usuario las aceptó y tiene `marca.gestionar` o `categoria.gestionar`; productos en `PRICE_PENDING`. Una falla a mitad no deja nada escrito | IMP-20 | 0,5 |
| IMP-22 | Compatibilidades | Una sola fila por producto y vehículo, aunque el vehículo venga en la columna y en la hoja | IMP-21, IMP-14 | 0,25 |
| IMP-23 | Ubicación y movimiento `INVENTARIO_INICIAL` | Un movimiento por fila con cantidad mayor que 0, con usuario, motivo, ubicación y costo; cantidad 0 asigna ubicación sin movimiento. Saldo igual a la suma de movimientos | IMP-21, IMP-15 | 0,5 |
| IMP-24 | Estado `APPLIED`, concurrencia y auditoría | Dos aplicaciones del mismo lote: una gana y la otra recibe un error claro; una sola auditoría por lote con el conteo | IMP-23 | 0,5 |

### G. Reversión

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| IMP-25 | Precondición | Si algún producto del lote tuvo un movimiento posterior, se rechaza y lista cuáles | IMP-24, IMP-03 | 0,5 |
| IMP-26 | Movimientos inversos | No borra kardex; aplica inversos con motivo y usuario; los productos creados por el lote quedan `DISCONTINUED`; lote `REVERTED`; auditoría. Saldo igual a la suma de movimientos después de revertir | IMP-25 | 0,5 |
| IMP-27 | Reversión con un movimiento concurrente | Una venta o ajuste mientras se revierte: uno de los dos se rechaza y los saldos quedan coherentes | IMP-26 | 0,25 |

### H. Pantallas

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| IMP-28 | Subir el archivo y elegir sucursal | Funciona solo con teclado; el error de archivo (IMP-04, IMP-05) se anuncia a lectores de pantalla | IMP-18 | 0,5 |
| IMP-29 | Reporte por fila | Filtro por error y advertencia, salto a la fila y descarga | IMP-19 | 0,5 |
| IMP-30 | Confirmar | Muestra el resumen y pide aceptar marcas y categorías nuevas antes de aplicar | IMP-21 | 0,5 |
| IMP-31 | Historial de lotes y revertir | Revertir pide confirmación, muestra el motivo del rechazo y solo aparece con el permiso | IMP-26 | 0,5 |

### I. Cierre

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| IMP-32 | Prueba de punta a punta con la plantilla | Un archivo generado con la estructura de la plantilla y 1.000 filas, 3 malas: se corrige, se aplica, el buscador lo encuentra y se revierte | IMP-31 | 0,5 |

## 4. Estimación

Suma de topes: **13,75 dp** en 32 tareas; sin IMP-16, que es de la etapa 2, el piloto suma 13,5 dp en 31 tareas. Los topes son techos, no estimaciones.

`docs/diseno-importador.md` estima 4 – 6,5 dp. La diferencia sale de lo que esa estimación no contaba: librería y su ADR, migración del lote, validación contra la base separada de la validación en el archivo, permiso de reversión, concurrencia y la prueba de punta a punta. Antes de aprobar el plan conviene decidir qué estimación usa `docs/decisiones-piloto.md` para el HITO 4.

## 5. Tests que pide el diseño y dónde quedan

| Test de `docs/diseno-importador.md` | Tarea |
|---|---|
| 3 filas malas de 1.000: el reporte trae esas 3 y no se aplica nada | IMP-11, IMP-17 |
| El mismo archivo corregido: se aplican las 1.000 | IMP-32 |
| Sin costo o con costo 0; sin ubicación | IMP-08 |
| Moneda inválida | IMP-08 |
| USD sin tipo de cambio (**etapa 2**) | IMP-16 |
| Código interno repetido en el archivo y contra la base; OEM repetido permitido | IMP-07, IMP-12 |
| Fila `EJEMPLO` | IMP-07 |
| El mismo archivo dos veces | IMP-17 |
| Falla a mitad de la aplicación | IMP-21 |
| Saldo igual a la suma de movimientos al aplicar y al revertir | IMP-23, IMP-26 |
| Revertir con movimiento posterior | IMP-25 |
| Sin permiso: 403; reporte sin `producto.ver_costo`: sin costos | IMP-18, IMP-19 |
| Dos aplicaciones del mismo lote | IMP-24 |
