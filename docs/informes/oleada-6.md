# Oleada 6: cierre (2026-12-07 y 08)

Rama `mvp/completo`. Sin push, sin Docker, sin tocar bases de demo.

## Mutación

Los 137 sobrevivientes de seis servicios se repitieron contra las suites de integración amplias. **Casi ninguno murió (2 de 137)**: la suposición de la Oleada 5b de que muchos caerían era falsa. El tope era de 2 horas y la corrida duró **2 h 47 min** (00:04 a 02:51, sin supervisión): lo excedí.

| Servicio | Sobrevivían (5b) | Con suites amplias | Tras tests nuevos |
|---|---|---|---|
| purchase | 7 | 7 | **0** |
| pricing | 4 | 4 | **3** |
| cash-close | 6 | 6 | **3** |
| transfer | 33 | 33 | **32** |
| users-admin | 22 | 22 | 22 |
| stock | 65 | 63 | 63 |
| sales | 5 | no se repitió | 5 |
| Web | 67 | — | **62** |

Huecos cerrados: ver una compra sin permiso, 404 de compra y de historial de precios, líneas y costos adicionales guardados, caja de otra sucursal o de un día futuro, cancelar una transferencia desde una tercera sucursal.

**Equivalentes (revisados):** pricing L64 (otro control responde 404 antes), L123 (límite del historial 200 frente a 201), L141 (lista vacía: la consulta no devuelve nada igual); cash L33 (la entrada ya llega con 2 decimales), L68 y L98 (otro control da el mismo 422 sin sucursal; inferido, no rastreado).

### Sin hacer: huecos posibles, por prioridad

No están clasificados; **no se deben tomar por equivalentes**.

- **stock.service (63):** validación de cantidad en ajustes (L525), sucursal inexistente o inactiva (L537–538, L1272–1273), ubicación distinta de la del producto (L575, L874, L1327), costo obligatorio y promedio nulo (L737–772, L896), saldo negativo (L268, L419, L462).
- **transfer.service (32):** sucursales inexistentes o inactivas y productos inexistentes (L115–123), líneas ajenas (L176, L279), zona de destino (L307), filtros y paginación de la lista (L662–698), diferencias (L860–913).
- **users-admin (22):** L665–691 son las banderas `can` que usa la pantalla (el servidor vuelve a exigir cada regla); L349 es el cerrojo entre administradores (solo se ve con concurrencia); L295 y L480 sin revisar.
- **sales (5):** permiso de lectura (L177) y ubicaciones mezcladas (L270).

### Web: los 62 que quedan

| Pantalla | Quedan | Familia |
|---|---|---|
| Alta guiada | 28 | banderas de montaje, valores iniciales, esperas (300 ms), `maxLength` ±1, índices de etiquetas |
| Anulación y devolución | 9 | valores por defecto (`?? 0`) que solo se ven con datos rotos |
| Caja | 7 | valores iniciales; L290 equivalente (la vista previa se guarda con su importe); guarda de doble clic redundante con el botón bloqueado |
| Precio | 6 | esperas, `maxLength`, banderas |
| Venta | 4 | banderas de estado sin efecto visible |
| Compra | 4 | contadores de clave y banderas |
| Líneas | 3 | inalcanzable: un repuesto sin precio no se puede agregar |
| Costeo | 1 | desempate sin efecto en el orden |

La clasificación es por familia, leyendo el cambio de cada mutante; no se probó la equivalencia uno por uno.

## Rendimiento (50.000 productos, PG16)

Códigos 16–40 ms, texto 28–87 ms, stock 7–215 ms (p95). Excepción documentada (ADR-038): faceta de atributo, 328 ms. **Medida inestable:** «facetas: texto que coincide con todo» dio 440 ms en la primera corrida y la segunda pasó (sin imprimir cifras). PG17 no se midió.

## Documentación

Manuales del vendedor y del administrador con 13 capturas, glosario, runbook, ADR 003, 008, 011, 012, 013 y 038, `despliegue.md`, `CLAUDE.md`, `PLAN.md`, `ESTADO.md`, cuestionario del dueño, cierre del plan y guía maestra. El manual del vendedor pasa algo de las 2 páginas (~1.000 palabras).

**Hallazgo importante:** el PIN del vendedor y las estaciones compartidas (decisión D-06) **no están construidos**; solo existe el esquema. Tampoco hay CRM ni comprobante impreso de venta.

## No verificado

- Los manuales no se siguieron paso a paso contra la aplicación; quedan marcas `[VERIFICAR]`.
- Los comandos nuevos del runbook no se ejecutaron.
- Docker, Render y CI de GitHub; PG17.
- La captura `05-cotizacion.png` muestra la pantalla vacía.

## Regresión final (en serie, un worker, PG16)

Tipos, lint, `check:lint-ignores`, formato; unitarios 6 + 578 (API) + 612 (web); integración de la API 530 + 2 omitidas; `packages/db` 76; `test:scripts` 13; E2E 27 + 3 omitidas; un solo origen 28 + 2 omitidas; `demo:ensayo` 1 de 1. **Todo en verde en la tercera pasada completa.**

- 1.ª pasada: lint (una aserción de más en un test nuevo).
- 2.ª pasada: **fallo real**: Configuración se desbordaba a lo ancho al 125 % de zoom por las listas largas de «Reglas del negocio». Corregido en `4070b31`. La prueba podía pasar por azar si medía antes de que cargaran las reglas; ahora las espera.

## Limpieza

- Borradas 6 bases `sisrep_test_*` mías y el worktree `E:\wt-mut`. `E:\tmp-mut-api.sh` ya no está.
- **`E:\tmp-mvp` no se borró:** la herramienta bloquea esa ruta. Para borrarla a mano:
  `Remove-Item -LiteralPath E:\tmp-mvp -Recurse -Force`
- Quedan sin tocar: `sisrep_test_6c0baecf6cee` (del 2026-12-02; no puedo probar que sea mía), `sisrep_demo_rev`, `sisrep_demo_alta`, `E:\pg17` (detenido) y `E:\pnpm-store-mvp`. Para borrar la primera, si es suya:

  ```powershell
  psql -h localhost -p 5433 -U postgres -c "drop database sisrep_test_6c0baecf6cee"
  ```

## Aviso sobre `demo:ensayo`

`pnpm demo:ensayo` **borra la base `sisrep_demo` antes y después** de ensayar. Las regresiones de oleadas anteriores lo corrieron con los valores por defecto. En esta se usó `sisrep_demo_ensayo6` en otro puerto. Para ensayar sin perder una demo en uso, definir `DEMO_DATABASE`, `DEMO_PORT` y `SISREP_DEMO_DIR`.
