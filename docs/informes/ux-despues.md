# UX: las mismas tareas, antes y después

Rama `ux/coherencia`, desde el alta de producto terminada (`44be583`). Medición con Playwright y las mismas reglas que [ux-antes.md](ux-antes.md):

- **Paso:** cada acción de la persona.
- **Clic:** un campo que no tiene el foco cuesta 1; un selector cuesta 2; elegir un archivo cuesta 2.
- **Teclas:** Enter, Esc, F2… cuentan como paso, no como clic.

«Antes» se midió en `sisrep_demo_ux` (puerto 8095). «Después» se midió en una demo nueva, `sisrep_demo_ux_despues` (puerto 8096), con el mismo seed, así que las dos corridas parten del mismo estado. Capturas: [ux-despues/](ux-despues/).

## Pasos y clics

| # | Rol | Tarea | Pasos antes → después | Clics antes → después | Qué cambió en el camino |
|---|---|---|---|---|---|
| 1 | VENDEDOR | Buscar por OEM y por vehículo | 6 → 6 | 1 → **0** | F3 abre la búsqueda desde cualquier pantalla. Esc limpia la búsqueda y deja el foco (antes, Ctrl+A). [01](ux-despues/01-vendedor-busca-oem.png), [02](ux-despues/02-vendedor-busca-vehiculo.png) |
| 2 | VENDEDOR | Vender 3 ítems | 11 → 11 | 1 → **0** | F2 abre la venta. El total dice «Total» (no «TOTAL ESTIMADO»). [03](ux-despues/03-vendedor-venta-tres.png), [04](ux-despues/04-vendedor-venta-cobrada.png) |
| 3 | VENDEDOR | Cotizar 2 ítems | 8 → 8 | 2 → **1** | F4 abre la cotización. Los atajos están a la vista y F9 guarda (la medición usó el botón, como antes). [05](ux-despues/05-vendedor-cotizacion-armada.png), [06](ux-despues/06-vendedor-cotizacion-guardada.png) |
| 4 | VENDEDOR | Devolver un ítem | 8 → 8 (lo hace el admin) | 8 → 8 | El vendedor sigue sin poder hacerlo (es un permiso, no se toca). Ahora Inicio le dice a quién pedirlo. [07](ux-despues/07-vendedor-menu-sin-devolver.png), [08](ux-despues/08-devolucion-llena.png), [09](ux-despues/09-devolucion-registrada.png) |
| 5 | ADMIN | Agregar un producto con stock | 8 → 8 | 9 → 9 | Mismo camino. Cambian los textos: «Ubicación» y no «zona», «A-02-2 (1 producto)», y «Falta completar» junto al botón. [10](ux-despues/10-admin-alta-vacia.png), [11](ux-despues/11-admin-alta-llena.png), [12](ux-despues/12-admin-alta-creada.png) |
| 6 | ADMIN | Cargar una compra con flete | 11 → 11 | 10 → 10 | Mismo camino. Hay estado vacío guiado y «Falta completar»; los dos «Quitar» son iguales y la columna dice «Ubicación (vacío: la que ya tiene)», sin el texto de ayuda que se cortaba. [13](ux-despues/13-admin-compra-vacia.png), [14](ux-despues/14-admin-compra-llena.png), [15](ux-despues/15-admin-compra-registrada.png) |
| 7 | ADMIN | Importar Excel con errores, y después el corregido | 19 → **11** | 22 → **14** | «Aceptar todas las ubicaciones» reemplaza 7 casillas y un botón. «Marcar todas» marca los vehículos. Los grupos de un solo ítem (marca, categoría) siguen con su casilla. Las incidencias muestran la columna del Excel («Compatibilidad: Año desde») y no `yearFrom`. [16](ux-despues/16-admin-importar-vacia.png), [17](ux-despues/17-admin-importar-errores.png), [18](ux-despues/18-admin-importar-validado.png), [19](ux-despues/19-admin-importar-aplicado.png) |
| 8 | ADMIN | Cambiar un precio | 6 → 6 | 5 → 5 | Mismo camino. El precio se muestra con el mismo formato en toda la página. [20](ux-despues/20-admin-precio-lleno.png), [21](ux-despues/21-admin-precio-aprobado.png) |
| 9 | ADMIN | Cerrar caja | 3 → 3 (**corrijo el «antes»: decía 4**) | 3 → 3 (antes decía 4) | El «antes» contó un clic en «Ver reporte» que no hacía falta: el reporte de hoy ya se carga al abrir. No hay mejora real en esta tarea. [22](ux-despues/22-admin-caja-inicio.png), [23](ux-despues/23-admin-caja-lista.png), [24](ux-despues/24-admin-caja-cerrada.png) |

**Totales:**

- **Vendedor** (3 tareas posibles): 25 → 25 pasos, 4 → **1** clic. La venta, la búsqueda y la cotización se abren con F2, F3 y F4 desde cualquier pantalla, Inicio incluido.
- **Admin** (5 tareas, con la caja corregida): 47 → **39** pasos, 49 → **41** clics. Todo el ahorro está en la importación.

Las otras tareas del admin no bajan de pasos: lo que cambió en ellas es el texto, el orden de la pantalla y la guía. La meta de la propuesta era «de 22 a unos 13 clics» en la importación. Quedó en 14, porque los grupos de un solo ítem conservan su casilla.

## Qué se construyó (un commit por pantalla)

| Commit | Pantalla | Qué |
|---|---|---|
| `cc56396` | Base común | `copy/glossary.ts` (textos, una palabra por concepto, y una prueba que impide volver a «zona», «kardex» o «estimado»). Componentes `ShortcutBar`, `EmptyState`, `MissingList` («Falta completar»), `RemoveButton` y `useShortcuts`. Formato de montos en campos (`formatAmountInput`) |
| `c7e601e` | Inicio | Tareas según los permisos, con su atajo. «Pendientes de hoy» muestra las cotizaciones abiertas y la caja de hoy sin cerrar; cada pendiente es un enlace. Aviso para quien no puede devolver ni anular |
| `f1da3bb` | Venta | Barra de atajos y estado vacío comunes; «Total». F2, F3 y F4 en todo el mostrador. «Monto recibido» empieza en «646,00», no en «646.0000» |
| `028e7ab` | Cotización | Atajos a la vista, F9 guarda, estado vacío guiado |
| `672d097` | Búsqueda | «Limpiar» (Esc), estado vacío al empezar y sin resultados, y equivalentes explicados («Idéntico al buscado», «Alternativo al buscado») |
| `4242f49` | Productos | Glosario («Ubicación», «Código interno (SKU)», el prorrateo explicado), «Falta completar», «Quitar» común y un solo formato de precio |
| `2dda016` | Compra | Estado vacío, «Falta completar» (solo guía, no bloquea), encabezados del glosario y «Quitar» común |
| `81940f8` | Importación | Columnas con el nombre del Excel, «Aceptar todas las ubicaciones» y «Marcar todas» |
| `258916e` | Anular y revertir | `ConfirmDialog` común. La reversión de un lote deja `window.confirm`; «kardex» pasa a «historial de movimientos» |
| `f708cb0` | Caja | Textos en el glosario; un día sin ventas usa el estado vacío guiado |
| `5baf6aa` | E2E | El texto nuevo de la compra (ver abajo) |

No cambió la lógica de negocio, ni los permisos, ni la API. El foco visible ya era una regla común (`:focus-visible` en `design/base.css`, con los tokens `--focus-width` y `--color-focus`), y los componentes nuevos la heredan. No hay CSS suelto: los estilos nuevos están en módulos CSS de `design/` con tokens, y `no-literals.test.ts` sigue pasando.

## Cambios en el E2E y su razón

| Archivo | Cambio | Razón |
|---|---|---|
| `counter.spec.ts`, `admin-config.spec.ts` | «Zona nueva…» → «Ubicación nueva…»; «Código de la zona nueva» → «Código de la ubicación nueva» | Una palabra por concepto: la pantalla ya decía «Ubicación» en la etiqueta y «zona» en la opción (`4242f49`) |
| `import.spec.ts` | `page.once('dialog', accept)` → clic en «Sí, revertir» del diálogo de la app, con revisión de axe | Ya no hay `window.confirm`; la confirmación es el `ConfirmDialog` común (`258916e`) |
| `counter.spec.ts` | «Ingresa en Sucursal 1.» → «La mercadería entra en Sucursal 1.» | «Ingresa» se leía como una orden (`2dda016`). Es un texto que se revisa, no un selector |

Los selectores por rol y nombre («Equivalentes con stock», «Ver reporte», «Aceptar ubicaciones», «Aplicar lote», «Sí, anular», «Monto recibido», los nombres del menú) no cambiaron. Las teclas que se ven en el menú son `aria-hidden` y no entran en el nombre del enlace. Las tareas de Inicio tienen nombres distintos de los del menú, para que `getByRole('link', { name, exact: true })` no encuentre dos.

## Pruebas

- **Unitarios web:** 44 archivos, 471 pruebas, todas pasan (`vitest --maxWorkers=4`). Lint y `tsc --noEmit` sin errores.
- **E2E:** 19 pasan y 2 se saltan (`single-origin`, igual que antes de esta rama). La primera corrida falló en el texto «Ingresa en…»; lo corregí (`5baf6aa`) y la segunda corrida completa pasó.
- **demo:ensayo:** 15 de 15 pasos «ok», en `sisrep_demo_ensayo_ux`, puerto 8097. Al terminar, el ensayo borró su base.
- `pnpm build` sin errores.

## Lo que no verifiqué o no se hizo

- **«Productos sin precio aprobado» en Pendientes de hoy:** no está. La API no tiene un endpoint que los liste, y el pedido no permite cambiar la API. Hoy Inicio muestra solo las cotizaciones abiertas y la caja sin cerrar.
- **Las cotizaciones abiertas se cuentan sobre las 20 más recientes** (`GET /cotizaciones` trae 20). Con más de 20 abiertas, el número se queda corto.
- **«Idéntico»** no pasó a «Mismo repuesto, otra marca», como decía la propuesta: un repuesto idéntico puede ser de la misma marca, y esa frase afirmaría algo que el dato no dice. Quedó «Idéntico al buscado», que además mantiene el texto que revisa el E2E.
- **«SKU» y «prorrateo» siguen en pantalla**, siempre con su explicación al lado. Son las palabras del pedido del alta guiada.
- **«Alta: … · sin registro de quién» sigue en las tarjetas de búsqueda.** Fue un pedido explícito anterior; quitarlo es decisión del dueño.
- **Precios con 4 decimales:** un precio sugerido como Bs 73,1482 se muestra así en todas partes. Antes, la vista previa decía 73,1482 y la ficha 73,15, para el mismo valor. Redondear el precio a centavos es una regla de negocio y no la decidí. **Pregunta para el dueño:** ¿el precio aprobado se redondea a centavos?
- **Caja sin confirmación extra al cerrar:** «Corregir cierre» ya permite corregir un cierre, y un clic más no compensaba. La propuesta lo dejaba como opción.
- **El molde de los mensajes** (qué pasó, por qué, qué hacer) se aplicó a los textos que pasaron al glosario. Los mensajes que arma la API, y los de pantallas fuera de las tareas (stock por sucursal, configuración), siguen como estaban.
- **Lo mismo que en el «antes»:**
  - los tiempos son del robot, no de una persona;
  - no probé un navegador en español (la fecha de la caja se ve en formato en-US en Playwright);
  - no probé con un lector de pantalla real, solo roles y etiquetas;
  - no recorrí las pantallas que no están en las tareas.
- **La corrida de «errores de ejemplo» del admin** (no es una tarea) se cortó en la caja: la caja ya estaba cerrada y el campo no existe ([26](ux-despues/26-caja-ya-cerrada.png)), igual que en el «antes». No afecta las cifras.
- **No hice push**, como pide la consigna.
