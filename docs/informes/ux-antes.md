# UX antes de tocar nada: tareas reales contadas

Rama `ux/coherencia` (desde `flujos/alta-producto`, `44be583`), 2026-12-03. Demo propia `sisrep_demo_ux` en el puerto 8095, con el seed de demostración (una sucursal, «Casa central»). Recorrido con Playwright (Chromium, 1366 × 768), usuarios `vendedor` y `admin` de la demo. Capturas en [`ux-antes/`](ux-antes/).

## Cómo se cuenta

Las mismas reglas servirán para medir el «después».

- **Paso:** una acción de la persona: un clic, una tecla especial (Enter, Tab, F9, Ctrl+A), escribir un campo o elegir de una lista.
- **Clic:** escribir en un campo que no tiene el foco cuesta 1 clic (para ponerlo). Un selector cuesta 2 (abrir y elegir) y elegir un archivo también 2. Las teclas no son clics.
- Cada tarea empieza con la persona ya dentro del sistema, en cualquier pantalla. El primer paso es ir a la pantalla por el menú.
- **Tiempo:** lo que tardó el robot, no una persona. Sirve solo para ver esperas del sistema.

El pedido habla de 8 tareas, pero la lista tiene 9 (4 del vendedor y 5 del admin). Medí las 9.

## Tabla

| # | Rol | Tarea | Pasos | Clics | Teclas | Campos | Capturas | Jerga a la vista | Errores o mensajes confusos |
|---|---|---|---|---|---|---|---|---|---|
| 1 | VENDEDOR | Buscar por OEM (`90915 yzze1`) y por vehículo (`corolla 2010 filtro aceite`) | 6 | 1 | 3 | 2 | [01](ux-antes/01-vendedor-busca-oem.png), [02](ux-antes/02-vendedor-busca-vehiculo.png) | «Idéntico» (sin decir idéntico a qué); «Equivalentes con stock»; cada tarjeta dice «Alta: 03/12/2026, 15:28 · sin registro de quién», un dato del admin que el vendedor no necesita | Para buscar otra cosa hay que borrar lo anterior (Ctrl+A), sin botón de limpiar. Sin resultados: «No hay productos para «zzzz no existe».» sin sugerir buscar por vehículo o por nombre ([28](ux-antes/28-error-busqueda-sin-resultados.png)) |
| 2 | VENDEDOR | Vender 3 ítems | 11 | 1 | 7 | 3 | [03](ux-antes/03-vendedor-venta-tres.png), [04](ux-antes/04-vendedor-venta-cobrada.png) | «TOTAL ESTIMADO» (¿por qué estimado?); «N.º de factura física» | Ninguno en el camino feliz. Es la única pantalla con atajos a la vista («Enter agrega · F9 cobra»). F9 sin ítems: «Agrega al menos un repuesto.» ([27](ux-antes/27-error-venta-vacia.png)), claro |
| 3 | VENDEDOR | Cotizar 2 ítems | 8 | 2 | 4 | 2 | [05](ux-antes/05-vendedor-cotizacion-armada.png), [06](ux-antes/06-vendedor-cotizacion-guardada.png) | «Convertir en venta» | Al convertir, «Monto recibido (Bs)» viene lleno con **«646.0000»**: punto y 4 decimales, mientras el total dice «Bs 646,00». Sin atajos a la vista, aunque la pantalla usa el mismo buscador que la venta |
| 4 | VENDEDOR | Devolver un ítem | **No puede**: «Anular o devolver» no está en su menú (sin `venta.devolver`, [07](ux-antes/07-vendedor-menu-sin-devolver.png)). Hecho por el admin: 8 | 8 | 1 | 3 | [08](ux-antes/08-devolucion-llena.png), [09](ux-antes/09-devolucion-registrada.png) | «Forma de reintegro»; «(quedan 1)» | El vendedor no recibe ningún aviso de a quién pedirlo. La devolución no tiene confirmación; la anulación, en la misma pantalla, sí |
| 5 | ADMIN | Agregar un producto con stock (alta guiada) | 8 | 9 | 0 | 5 | [10](ux-antes/10-admin-alta-vacia.png), [11](ux-antes/11-admin-alta-llena.png), [12](ux-antes/12-admin-alta-creada.png) | «SKU», «prorrateo», «Costo unitario = compra + prorrateo», «Margen mínimo propio», «zona» (la etiqueta dice «Ubicación») | «Se puede vender a Bs 73,1482» y, en la misma página, «Precio vigente: Bs 73,15». La zona «A-02-2 (1 productos)» |
| 6 | ADMIN | Cargar una compra con flete | 11 | 10 | 2 | 4 | [13](ux-antes/13-admin-compra-vacia.png), [14](ux-antes/14-admin-compra-llena.png), [15](ux-antes/15-admin-compra-registrada.png) | «Costo real (vista previa)», «Reparto: Por valor / Por unidad», «Costos adicionales», «Ingresa en Casa central» | Costo real con 4 decimales («Bs 540,0000») y sin total de la compra. El texto de ayuda de «Ubicación» se corta («La de la sucursa»). Dos botones «Quitar» con estilos distintos. Sin líneas: «Agrega al menos un repuesto.» ([25](ux-antes/25-error-compra-vacia.png)), claro |
| 7 | ADMIN | Importar Excel con errores, y después el corregido hasta aplicarlo | 19 (+ corregir el archivo fuera del sistema) | 22 | 0 | 0 | [16](ux-antes/16-admin-importar-vacia.png), [17](ux-antes/17-admin-importar-errores.png), [18](ux-antes/18-admin-importar-validado.png), [19](ux-antes/19-admin-importar-aplicado.png) | «Lote», «Aplicar lote», «Total valorizado», «Incidencias», «Advertencias» | La columna «COLUMNA» muestra nombres internos en inglés (**`productCode`**, **`yearFrom`**) junto a otros en español. La fila 2 repite el mismo error dos veces. 11 casillas, una por cada ubicación, marca, categoría o vehículo nuevo, y un orden obligatorio: primero «Aceptar ubicaciones», después lo demás («Acepta las ubicaciones nuevas antes de aplicar.») |
| 8 | ADMIN | Cambiar un precio (FIL-001 de Bs 68 a Bs 95) | 6 | 5 | 1 | 3 | [20](ux-antes/20-admin-precio-lleno.png), [21](ux-antes/21-admin-precio-aprobado.png) | «Aprobar precio», «Precio vigente», «kardex» (en la ayuda de la ubicación de la misma página) | El formulario de precio está debajo del de edición, en una página con dos botones de guardar. No muestra costo ni margen (ya anotado en [flujos-admin.md](flujos-admin.md)) |
| 9 | ADMIN | Cerrar caja sin diferencia | 4 | 4 | 0 | 1 | [22](ux-antes/22-admin-caja-inicio.png), [23](ux-antes/23-admin-caja-lista.png), [24](ux-antes/24-admin-caja-cerrada.png) | «Neto», «IT», «Costo de lo vendido», «El reporte solo lee» | Hay que pulsar «Ver reporte» aunque la fecha y la sucursal ya están puestas. Con la caja cerrada, el campo desaparece y queda «Corregir cierre» ([26](ux-antes/26-caja-ya-cerrada.png)). El campo de fecha se vio como «12/03/2026» y el título como «03/12/2026»: es el idioma del navegador de Playwright (en-US); no lo comprobé con un navegador en español |

**Totales:** vendedor, 25 pasos y 4 clics en sus 3 tareas posibles (la cuarta no la puede hacer). Admin, 48 pasos y 50 clics en 5 tareas, más la devolución (8 pasos y 8 clics).

## Lo que se repite en todas las pantallas

- **El inicio no ayuda a empezar.** Los dos roles ven una lista de enlaces igual al menú lateral ([29](ux-antes/29-vendedor-inicio.png), [30](ux-antes/30-admin-inicio.png)), sin la barra lateral y con otro diseño. No hay tareas ni pendientes: ni cotizaciones abiertas, ni productos sin precio después de importar, ni la caja de hoy sin cerrar.
- **Cada pantalla tiene su propio patrón.** Título y acciones en lugares distintos; resultados en avisos con estilos distintos («Compra registrada.» arriba, «Producto creado» en una franja verde, la caja en un recuadro gris). Botones secundarios con estilos distintos (los dos «Quitar» de la compra). Los atajos se ven solo en la venta.
- **El mismo concepto con varios nombres:** Ubicación / zona, Repuesto / producto, Precio de compra unitario / Costo unitario / Costo real, Alta / Nuevo producto, Lote / importación.
- **Los decimales cambian según la pantalla:** Bs 73,1482 y Bs 73,15 para el mismo precio; «646.0000» en un campo y Bs 646,00 en el total; «Bs 540,0000» en la compra.
- **Los mensajes de error usan tres voces:** imperativo («Agrega al menos un repuesto.»), nombres internos (`productCode`) y frases largas con dos ideas.
- **Estados vacíos:** la compra y la cotización vacías no explican qué hacer primero; la búsqueda sin resultados no da salida.

## Lo que no verifiqué

- Tiempos de una persona real: los tiempos son del robot.
- Un navegador con el idioma en español (la fecha de la caja).
- Pantallas que no están en las tareas: stock por sucursal, configuración, edición completa de producto, conversión de cotización con autorización.
- Lectores de pantalla: solo leí roles y etiquetas a través de Playwright.

## Propuesta (sin construir): 3 mejoras por rol

Nada de esto toca la lógica de negocio, los permisos ni la API. Todo se hace con componentes compartidos y un solo archivo de textos.

### VENDEDOR

1. **Inicio por tareas.** Tres botones grandes con su atajo a la vista («Vender · F2», «Buscar · F3», «Cotizar · F4») y las cotizaciones abiertas de la sucursal con «Abrir». Quien no puede devolver ve «Para devolver o anular, pide a un administrador», en vez de no ver nada. Efecto: la venta parte del inicio sin ir al menú; deja de faltar la explicación de la devolución.
2. **Patrón común de pantalla de mostrador** (búsqueda, venta y cotización): título, una línea de atajos siempre visible, el campo con foco, la tabla de líneas, el total y la acción principal abajo a la derecha. Un mismo `ScreenHeader`, `ShortcutBar`, `ResultNotice` y `EmptyState`. Se suman el botón «Limpiar» (Esc) en la búsqueda y un estado vacío con salida («Prueba con el vehículo: “corolla 2010 filtro”»). Efecto: −1 paso en la búsqueda (Esc en vez de Ctrl+A) y la misma forma de trabajar en las 3 pantallas.
3. **Glosario y montos.** Un archivo de textos (`glossary.ts`): «Idéntico» pasa a «Mismo repuesto, otra marca»; «TOTAL ESTIMADO» a «Total»; el «Alta… sin registro de quién» deja de verse en la búsqueda. Además, un formateador de montos único para campos y totales: «Monto recibido» empieza en «646,00».

### ADMIN

1. **Inicio por tareas con pendientes.** «Pendientes de hoy»: caja sin cerrar, productos sin precio aprobado (después de importar), cotizaciones abiertas. Cada pendiente lleva a su pantalla. Debajo, las acciones frecuentes: «Agregar producto», «Cargar compra», «Importar Excel», «Cambiar precio», «Cerrar caja». Efecto: «Cerrar caja» desde el inicio ya abre el reporte de hoy (−1 paso, sin «Ver reporte»); los precios pendientes del importador quedan a la vista.
2. **Patrón común de pantalla de formulario** (alta, compra, importación, precio, caja, configuración): secciones numeradas como el alta guiada, una lista «Falta completar» junto a la acción principal, el resultado siempre en el mismo aviso arriba, montos con el mismo formateador (2 decimales en pantalla; 4 solo donde el costo los usa, rotulado «costo por unidad»), y un `ConfirmDialog` común donde hoy ya hay confirmación. En la importación, un solo «Aceptar todo lo nuevo» por grupo, en lugar de una casilla por ítem; el orden lo sigue pidiendo la pantalla, solo que en un clic. Efecto en la importación: de 22 a unos 13 clics. Es una propuesta: si el dueño quiere revisar ítem por ítem, quedan las casillas.
3. **Glosario y mensajes de error.** Una palabra por concepto: «Ubicación» (no «zona»), «Repuesto», «Costo por unidad». El «prorrateo» y el «kardex» pasan a explicarse con palabras («flete y aduana repartidos entre las unidades», «historial de movimientos»). En la importación, los nombres internos (`productCode`, `yearFrom`) se muestran con el nombre de la columna del Excel, sin repetir un error en la misma fila. Los mensajes siguen un molde: qué pasó, por qué y qué hacer. Esto cambia solo los textos de la web. Si un mensaje viene armado desde la API (como `productCode`), la web lo traduce por su código y no se cambia la API.

### Común a los dos (lo pide el punto 3 del pedido)

Foco visible igual en todos los controles (un token del sistema de diseño, no CSS suelto), atajos a la vista en cada pantalla que los tenga y estados vacíos guiados. Si un selector de E2E cambia, se anota la razón en el commit.

**Espero el OK** (y qué mejoras sí o no) antes de construir.
