# Demostración para el dueño: recorrido de 15 minutos

Guion para mostrar el piloto con los datos de `seed:demo`. Cada paso dice qué tecla o clic dar y qué se debe ver. Se ensayó completo el 2026-11-26 sobre un clon limpio (informe `docs/informes/preparacion-demo.md`); los tiempos entre paréntesis son los medidos en una PC de 8 GB.

Los datos son ficticios: la tienda «Repuestos Demo (piloto)», una sucursal «Casa central», 40 repuestos y dos usuarios.

## Antes de la reunión (20 minutos, sin el dueño)

1. Levanta el sistema con el «Arranque rápido» del `README.md`, **incluido el paso 2 (llaves fijas)**. Sin ese paso, si la API se reinicia durante la demo, el admin no puede volver a entrar.
2. Carga el seed de demostración (paso 4 del README) y anota la contraseña temporal.
3. Entra como `admin`: cambia la contraseña, enrola el 2FA con el teléfono que vas a llevar y guarda los códigos de recuperación.
4. Entra como `vendedor` en **otra ventana del navegador, en modo privado** (Ctrl+Mayús+N en Chrome o Edge): cambia la contraseña. Así cada ventana queda con su usuario y no hay que salir y entrar durante la demo.
5. Como `admin`, en **Configuración** → «Venta bajo el margen», marca «Vender bajo el margen mínimo pide autorización» y pulsa **Guardar interruptor**. Debe decir «Encendido: hace falta autorizar.»
6. Ten a mano los dos Excel de `docs/demo/`: `importacion-con-errores.xlsx` e `importacion-corregida.xlsx`.
7. **No ensayes la importación sobre la misma base**: un archivo ya subido no se puede volver a subir («Ese archivo ya se subió»). Para ensayar, hazlo en otra copia (`docker compose -p sisrep-ensayo …`) o vuelve a empezar con `docker compose down -v` y el seed.

Ventana A: `admin`. Ventana B: `vendedor`.

## El recorrido

### 1. Primera carga desde Excel, con errores a propósito (3 min) — ventana A

1. Menú **Importación**. Clic en «Archivo de la plantilla», elige `importacion-con-errores.xlsx`. «Sucursal del stock inicial»: **Casa central**. Clic en **Validar archivo**.
2. Se ve (en menos de 2 s): «Con errores: corrige el archivo y súbelo de nuevo». «Filas: 18. Errores: 7. Advertencias: 3.» y la tabla «Incidencias por fila»:
   - fila 2: la fila de ejemplo de la plantilla sin borrar;
   - fila 13: falta la ubicación;
   - fila 14: costo 0;
   - fila 15: cantidad «2,5»;
   - filas 3 y 16: código interno repetido;
   - fila 17: moneda USD;
   - fila 18: el producto ya existe y se omite (advertencia);
   - fila 19: vehículos en la columna de compatibilidad, que todavía no se importan (advertencia).
3. Qué decir: **no se cargó nada**. El sistema valida primero y explica fila por fila qué corregir.
4. Elige ahora `importacion-corregida.xlsx` y clic en **Validar archivo** (unos 0,6 s). Se ve «Validado: listo para aplicar», 10 productos nuevos, 94 unidades, «Total valorizado: Bs 9.440,00», y lo que se va a crear: 7 ubicaciones, la marca Valeo y la categoría Embragues.
5. Marca **cada casilla** de las ubicaciones y clic en **Aceptar ubicaciones**. Marca también las casillas de Valeo y de Embragues. Recién entonces se habilita **Aplicar lote**: clic.
6. En unos segundos: «Lote aplicado: 10 productos y 9 movimientos de stock inicial.» (uno de los diez tiene cantidad 0).

### 2. El precio lo aprueba el dueño (1 min) — ventana A

1. Menú **Productos**. En «Buscar un producto para editar» escribe `IMP-007`, **Enter**, **Enter**.
2. Abajo, «Precio de venta» dice «Sin precio aprobado: el producto no se puede vender.»
3. «Precio nuevo (Bs)»: `1750`. **Tab**, motivo: «Precio de lanzamiento». Clic en **Aprobar precio**. Se ve «Precio vigente: Bs 1.750,00.»
4. Qué decir: lo importado entra con costo pero sin precio; hasta que el dueño lo aprueba, aparece en la búsqueda pero no se vende (F13).

### 3. Buscar como en el mostrador (2 min) — ventana B

1. Menú **Buscar repuestos**. El cursor ya está en el cuadro. Escribe `90915 yzze1` (el OEM con espacio y en minúsculas) y **Enter**.
2. Se ven 3 filtros de aceite con el mismo OEM, con precio, stock y **ubicación** (A-01-1). Respuesta en unos 30 ms.
3. El segundo, «Filtro de aceite Corolla/Yaris (alternativo)» de Bosch, dice «Sin stock en ninguna sucursal». Clic en **Ver equivalentes con stock**: aparecen los otros dos, marcados «Idéntico», con su stock y ubicación.
4. Borra y escribe `filtro aceite corolla`, **Enter**: aparecen los filtros por nombre.
5. **No escribas el año** («corolla 2010 filtro aceite»): todavía no hay compatibilidad por vehículo y no encuentra nada. Ver la pregunta 7.

### 4. Compra con flete y costo real (2 min) — ventana A

1. Menú **Compra**. En «Agregar repuesto a la compra» escribe `AMO-004`, **Enter**, **Enter**.
2. **Tab** lleva a la cantidad: `2`. **Tab**: costo unitario `390`.
3. Clic en **Agregar costo adicional**. Tipo: **Flete**. Importe: `300`. Reparto: **Por valor**.
4. La columna «Costo real (vista previa)» muestra Bs 540 por unidad: (2 × 390 + 300) / 2.
5. Clic en **Registrar compra**: «Compra registrada.»
6. Qué decir: el costo de cada amortiguador ya incluye el flete, y el costo promedio del producto sube. Esto prepara el paso 6.

### 5. Venta de 3 ítems solo con el teclado (2 min) — ventana B

1. Menú **Venta rápida**. El cursor está en «Agregar repuesto».
2. `FIL-001` **Enter** (busca), **Enter** (agrega). `BUJ-001` **Enter**, **Enter**. `COR-001` **Enter**, **Enter**. Con las flechas se elige otro resultado antes del segundo Enter.
3. **Tab** tres veces lleva a la cantidad de la bujía: escribe `4`.
4. Total estimado: Bs 887,00. «Monto recibido» se completa solo.
5. **F9**: «Venta N.º 1 registrada. Cambio: Bs 0,00.» (unos 0,3 s).

### 6. Venta bajo el margen, con autorización del admin (2 min) — ventanas B y A

1. Ventana B, **Venta rápida**: `AMO-004` **Enter**, **Enter**, **F9**.
2. Se ve: «La venta queda bajo el margen mínimo y necesita la autorización de un administrador. Guárdala como cotización…». Con el flete, el costo promedio dejó el precio de Bs 535 por debajo del 18 % de los amortiguadores.
3. Clic en **Guardar como cotización**: queda la Cotización N.º 1.
4. Ventana A, menú **Cotización**. En «Cotizaciones de la sucursal», clic en **Abrir N.º 1**. Clic en **Convertir en venta**.
5. Aparece «Autorizar venta bajo el margen». Escribe el motivo (obligatorio) y clic en **Autorizar y cobrar**.
6. Se ve: «Atención: la venta N.º 2 quedó bajo el margen mínimo. Queda registrada para revisión.»

### 7. Cotización impresa (1 min) — ventana A o B

1. En la Cotización N.º 1 (o una nueva: **Cotización**, agregar repuestos, **Guardar cotización**), clic en **Imprimir**.
2. Sale el documento con número, fecha, validez de 15 días, repuestos y total, y la leyenda «Precios en bolivianos. No es una factura.» La impresión oculta el menú y los botones.
3. Todavía no lleva nombre de la tienda ni del cliente (pregunta 8).

### 8. Devolución y anulación (1 min) — se explican, sin pantalla

La API las tiene (permisos `venta.devolver` y `venta.anular`, motivo obligatorio, movimiento inverso en el kardex) y se probaron en el ensayo, pero **no hay pantalla**. Qué decir: una venta nunca se borra; se anula o se devuelve con motivo, y el stock vuelve a su ubicación. Mostrar en el paso 9 cómo se ven en la caja si se cargaron antes por la API (`POST /api/v1/ventas/:id/devolver` y `/anular`, ver `docs/informes/preparacion-demo.md` §3).

### 9. Cierre de caja (1 min) — ventana A

1. Menú **Caja del día**. Clic en **Ver reporte**.
2. Se ve el resumen: ventas completadas y anuladas, IVA, IT, ventas bajo el margen y costo de lo vendido; la caja por forma de pago; las devoluciones del día; y «Efectivo esperado en caja».
3. «Efectivo contado (Bs)»: escribe un monto distinto del esperado, por ejemplo Bs 7 menos. El motivo pasa a ser obligatorio: escríbelo. Clic en **Cerrar caja**.
4. Se ve: «Caja cerrada por admin a las …: contado …, esperado …, diferencia Bs -7,00.» con el motivo. El cierre no se edita en el lugar: hay un botón «Corregir cierre» (no se probó en el ensayo).

## Qué no mostrar (o mostrar sabiendo que falta)

| Brecha | Qué pasa hoy |
|---|---|
| Búsqueda con año del vehículo | «corolla 2010 filtro aceite» no encuentra nada: no hay compatibilidad cargada |
| Devolución y anulación | Solo por la API |
| Precio en la línea de venta | No se edita en la venta: una venta bajo el margen solo ocurre si el costo subió después de aprobar el precio |
| Autorización en el mismo mostrador | El vendedor no puede pedir el PIN del admin ahí mismo: guarda una cotización y el admin la convierte desde su sesión. La venta queda a nombre del admin |
| Estaciones compartidas y PIN del vendedor (D-06) | No están construidos |
| Comprobante de venta | No se imprime; solo la cotización y la caja |
| Equivalentes | Muestran stock y ubicación, no el precio |
| Importes con 4 decimales | La vista previa de la compra («Bs 540,0000») y el monto recibido al convertir una cotización |
| Aceptar lo nuevo del Excel | Una casilla por ubicación, sin «marcar todas» |
| Aprobar precios | De a uno; no muestra el costo ni un precio sugerido al lado |

## Preguntas para el dueño

Lo que su reacción tiene que responder. Anotar la respuesta textual y quién la dio.

1. **Primera carga.** ¿Cuántas filas tendría su primer Excel? ¿Quién lo arma y de dónde salen los datos (otro sistema, cuadernos, el conteo)? ¿Tiene ya los códigos OEM y de proveedor, o solo el interno?
2. **Reimportar un código que ya existe.** Hoy esa fila se omite y el reporte avisa. ¿Espera eso, o que actualice el producto (nombre, costo, stock)?
3. **Devoluciones.** ¿Cómo devuelve el dinero: efectivo, QR, transferencia? ¿Quién autoriza una devolución? ¿Necesita la pantalla para el primer día?
4. **Caja.** ¿Quién cuenta la caja al cierre, el vendedor o el admin? ¿Una caja por sucursal o por vendedor? ¿Qué hace hoy con una diferencia?
5. **Impuestos.** ¿El contador validó el IVA del 13 % y el IT del 3 % (16 % en total), y que el margen se calcule sobre el precio sin esas cargas (lectura A de D-04)?
6. **Ventas bajo el margen.** ¿Le sirve que el vendedor guarde una cotización y el admin la convierta, o necesita autorizarla en el mostrador con su PIN? ¿A nombre de quién debe quedar esa venta?
7. **Vehículos.** ¿Busca por marca, modelo y año («corolla 2010»)? ¿Tiene esa información por producto, o habría que cargarla?
8. **Papeles.** ¿La cotización debe llevar el nombre de la tienda, NIT, dirección y el nombre del cliente? ¿Necesita imprimir un comprobante de cada venta?
9. **Lo que falta para vender mañana.** Si mañana tuviera que vender solo con esto, ¿qué pantalla le falta? ¿Qué haría hoy en papel que aquí no puede?
