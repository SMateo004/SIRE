# Demostración para el dueño: recorrido de 15 minutos

Guion para mostrar el piloto con los datos de `seed:demo`. Cada paso dice qué tecla o clic dar y qué se debe ver. Se ensayó completo el 2026-11-26 sobre un clon limpio (informe `docs/informes/preparacion-demo.md`); los tiempos entre paréntesis son los medidos en una PC de 8 GB.

Los datos son ficticios: la tienda «Repuestos Demo (piloto)», una sucursal «Casa central», 40 repuestos y dos usuarios.

## Antes de la reunión (20 minutos, sin el dueño)

1. Levanta el sistema. **Sin Docker, con el PostgreSQL instalado en la PC** (la URL de administración en `C:\secretos\sisrep-db-url.txt`, o en el archivo que diga `SISREP_DB_URL_FILE`), desde la raíz del repo:

   ```powershell
   pnpm build
   pnpm demo:up
   ```

   Crea la base `sisrep_demo`, la migra, carga el seed de demostración, fija las llaves del 2FA y de las sesiones, y deja la API sirviendo la web en http://localhost:8080 (`DEMO_PORT` para otro puerto). Tarda unos 10 s. **Anota la contraseña temporal** que muestra: sale una sola vez. Las llaves quedan fijas, así que si la API se reinicia el admin sigue entrando con su 2FA. `pnpm demo:down` la detiene y borra la base y las llaves.

   Con Docker: el «Arranque rápido» del `README.md`, **incluido el paso 2 (llaves fijas)**, y el seed (paso 4).
2. Ensayo automático del recorrido, opcional: `pnpm demo:ensayo` levanta una demo nueva, recorre los pasos 1 a 10 de abajo con Playwright, dice cuánto tardó cada uno y la baja. Después hay que volver a correr `pnpm demo:up` para la reunión.
3. Entra como `admin`: cambia la contraseña, enrola el 2FA con el teléfono que vas a llevar y guarda los códigos de recuperación. El admin ve dos sucursales (Casa central y Sucursal Norte): en «Sucursal activa» elige **Casa central** para los pasos 1 a 9.
4. Entra como `vendedor` en **otra ventana del navegador, en modo privado** (Ctrl+Mayús+N en Chrome o Edge): cambia la contraseña. Así cada ventana queda con su usuario y no hay que salir y entrar durante la demo.
5. Como `admin`, en **Configuración** → «Venta bajo el margen», marca «Vender bajo el margen mínimo pide autorización» y pulsa **Guardar interruptor**. Debe decir «Encendido: hace falta autorizar.»
6. Ten a mano los dos Excel de `docs/demo/`: `importacion-con-errores.xlsx` e `importacion-corregida.xlsx`.
7. **No ensayes la importación sobre la misma base**: un archivo ya subido no se puede volver a subir («Ese archivo ya se subió»). Para ensayar a mano, vuelve a empezar después con `pnpm demo:down` y `pnpm demo:up` (con Docker: otra copia con `docker compose -p sisrep-ensayo …`, o `docker compose down -v` y el seed).

Ventana A: `admin`. Ventana B: `vendedor`.

## El recorrido

### 1. Primera carga desde Excel, con errores a propósito (3 min) — ventana A

1. Menú **Importación**. Clic en «Archivo de la plantilla», elige `importacion-con-errores.xlsx`. «Sucursal del stock inicial»: **Casa central**. Clic en **Validar archivo**.
2. Se ve (en menos de 2 s): «Con errores: corrige el archivo y súbelo de nuevo». «Filas: 18. Errores: 13. Advertencias: 3.» y la tabla «Incidencias por fila». En la hoja Productos:
   - fila 2: la fila de ejemplo de la plantilla sin borrar;
   - fila 13: falta la ubicación;
   - fila 14: costo 0;
   - fila 15: cantidad «2,5»;
   - filas 3 y 16: código interno repetido;
   - fila 17: moneda USD;
   - fila 18: el producto ya existe y se omite (advertencia);
   - filas 2 y 19: vehículos escritos en la columna de Productos, que no se importan: van en la hoja Compatibilidad (advertencia).

   En la hoja Compatibilidad:
   - filas 2 y 3: las filas de ejemplo;
   - filas 4 y 5: el código IMP-001 lo tienen dos productos (por el repetido): no se adivina;
   - fila 15: un código que no está en Productos;
   - fila 16: los años al revés.
3. Qué decir: **no se cargó nada**. El sistema valida primero y explica fila por fila qué corregir.
4. Elige ahora `importacion-corregida.xlsx` y clic en **Validar archivo** (unos 0,6 s). Se ve «Validado: listo para aplicar», 10 productos nuevos, 94 unidades, «Total valorizado: Bs 9.440,00», y lo que se va a crear: 7 ubicaciones, la marca Valeo, la categoría Embragues y dos vehículos nuevos, «Toyota Etios 2012-2020» y «Toyota Fortuner 2016-2024». Los demás vehículos del archivo (Yaris, Hilux, Corolla) ya los trae el seed.
5. Marca **cada casilla** de las ubicaciones y clic en **Aceptar ubicaciones**. Marca también las casillas de Valeo, de Embragues y de los dos vehículos. Recién entonces se habilita **Aplicar lote**: clic.
6. En unos segundos: «Lote aplicado: 10 productos y 9 movimientos de stock inicial.» (uno de los diez tiene cantidad 0). Cada producto queda vinculado a sus vehículos de la hoja Compatibilidad.

### 2. El precio lo aprueba el dueño (1 min) — ventana A

1. Menú **Productos**. En «Buscar un producto para editar» escribe `IMP-007`: la sugerencia aparece sola; **Enter** la abre.
2. Abajo, «Precio de venta» dice «Sin precio aprobado: el producto no se puede vender.»
3. «Precio nuevo (Bs)»: `1750`. **Tab**, motivo: «Precio de lanzamiento». Clic en **Aprobar precio**. Se ve «Precio vigente: Bs 1.750,00.»
4. Qué decir: lo importado entra con costo pero sin precio; hasta que el dueño lo aprueba, aparece en la búsqueda pero no se vende (F13).

### 3. Buscar como en el mostrador (2 min) — ventana B

1. Menú **Buscar repuestos**. El cursor ya está en el cuadro. Escribe `90915 yzze1` (el OEM con espacio y en minúsculas) y **Enter**.
2. Se ven 3 filtros de aceite con el mismo OEM, con precio, stock y **ubicación** (A-01-1). Respuesta en unos 30 ms.
3. El segundo, «Filtro de aceite Corolla/Yaris (alternativo)» de Bosch, dice «Sin stock en ninguna sucursal». Debajo, sin hacer clic, el recuadro **Equivalentes con stock** muestra los otros dos, marcados «Idéntico», con su stock y ubicación.
4. Borra y escribe `corolla 2010 filtro aceite`, **Enter**. Arriba se ve «Vehículo: Toyota Corolla 2010. Se muestran solo los repuestos compatibles.», y cada resultado dice «Compatible». Salen los tres filtros de aceite del Corolla 2008-2013; con `corolla 2016` salen los del Corolla 2014-2019.
5. Qué decir: los vehículos son de demostración y la forma de cargarlos (marca, modelo y rango de años) todavía es un supuesto: ver la pregunta 7.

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
3. Todavía no lleva nombre de la tienda ni del cliente (pregunta 10).

### 8. Devolución y anulación (2 min) — ventana A

1. Menú **Anular o devolver**. El cursor está en «N.º de venta»: escribe `1`, **Enter**. Se ve la venta N.º 1 con sus tres repuestos, cuántos se vendieron y cuántos ya se devolvieron.
2. En «Devolver»: «Repuesto que se devuelve»: la bujía. «Cantidad»: `1`. «Forma de reintegro»: **QR**. «Motivo de la devolución»: «Rosca dañada». Clic en **Registrar devolución**.
3. Se ve «Devolución registrada: Bs 111,00 a reintegrar.», y la devolución aparece debajo de la venta. La bujía vuelve al stock, en su ubicación.
4. «N.º de venta»: `2`, **Enter**. En «Anular la venta», motivo: «El cliente desistió». Clic en **Anular venta**: pide confirmar («¿Anular la venta N.º 2?»). Clic en **Sí, anular**. Se ve «Venta N.º 2 anulada.».
5. Qué decir: una venta nunca se borra; se anula o se devuelve con motivo, y queda en la auditoría. Una venta con devoluciones ya no se anula: se devuelve el resto. La venta N.º 2 sigue a nombre del vendedor que la armó; el admin figura como quien la autorizó.

### 9. Cierre de caja (1 min) — ventana A

1. Menú **Caja del día**. Clic en **Ver reporte**.
2. Se ve el resumen: ventas completadas y anuladas, IVA, IT, ventas bajo el margen y costo de lo vendido; la caja por forma de pago; las devoluciones del día; y «Efectivo esperado en caja».
3. «Efectivo contado (Bs)»: escribe un monto distinto del esperado, por ejemplo Bs 7 menos. El motivo pasa a ser obligatorio: escríbelo. Clic en **Cerrar caja**.
4. Se ve: «Caja cerrada por admin a las …: contado …, esperado …, diferencia Bs -7,00.» con el motivo. El cierre no se edita en el lugar: hay un botón «Corregir cierre» (no se probó en el ensayo).

### 10. Transferencia entre sucursales (3 min) — ventana A

1. Arriba, «Sucursal activa»: **Sucursal Norte** (quien pide es la que recibe). Menú **Transferencias**: «Todavía no hay transferencias.»
2. **Solicitar transferencia**. «Se la pides a»: **Casa central**. En «Agregar repuesto al pedido» escribe `AMO-004`, **Enter**, **Enter**; cantidad `2`. Clic en **Solicitar transferencia** y **Sí, solicitar**. Queda «T-0001 · Solicitada» y todavía no se movió ningún stock.
3. Como el admin opera las dos sucursales, abajo está **Enviar mercadería** (se podría enviar menos de lo pedido, nunca más). **Sí, enviar**: «T-0001 · Enviada, en tránsito». Qué decir: salió del stock de Casa central al costo promedio y está en tránsito; mientras tanto no se puede vender y no cuenta en ninguna sucursal.
4. Más abajo, «Recibir»: cantidad recibida `1`. Como llegó menos, pide el motivo: «Una caja llegó rota». La ubicación se elige de la lista de la sucursal o «Ubicación nueva…» (escribe `N-01-1`). **Recibir mercadería**, **Sí, recibir**.
5. Se ve «T-0001 · Recibida con diferencia» y el aviso «Faltan 1 unidad de … siguen en tránsito hacia Sucursal Norte». Qué decir: el faltante no se pierde: queda a la vista con su motivo hasta que el administrador lo resuelva con un ajuste (esa pantalla todavía no existe: pregunta 10). El stock de Sucursal Norte entró al costo con que salió de Casa central.
6. Vuelve a poner «Sucursal activa» en **Casa central**.

## Qué no mostrar (o mostrar sabiendo que falta)

| Brecha | Qué pasa hoy |
|---|---|
| Vehículos | Marca, modelo y rango de años es un supuesto (PD-14). No hay pantalla para cargar o corregir vehículos: entran por la hoja Compatibilidad del Excel. La columna «Vehículos compatibles» de Productos no se importa |
| Devolución | De un repuesto por vez, en la sucursal de la venta y en la ubicación del repuesto |
| Precio en la línea de venta | No se edita en la venta: una venta bajo el margen solo ocurre si el costo subió después de aprobar el precio |
| Autorización en el mismo mostrador | El vendedor no puede pedir el PIN del admin ahí mismo: guarda una cotización y el admin la convierte desde su sesión. La venta queda a nombre del vendedor y el admin, como autorizador (PD-12) |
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
3. **Devoluciones.** ¿Cómo devuelve el dinero: efectivo, QR, transferencia? ¿Quién autoriza una devolución? ¿Devuelve a veces en otra sucursal que la de la venta?
4. **Caja.** ¿Quién cuenta la caja al cierre, el vendedor o el admin? ¿Una caja por sucursal o por vendedor? ¿Qué hace hoy con una diferencia?
5. **Impuestos.** ¿El contador validó el IVA del 13 % y el IT del 3 % (16 % en total), y que el margen se calcule sobre el precio sin esas cargas (lectura A de D-04)?
6. **Ventas bajo el margen.** ¿Le sirve que el vendedor guarde una cotización y el admin la convierta, o necesita autorizarla en el mostrador con su PIN? Hoy la venta queda a nombre del vendedor y el admin figura como quien autorizó: ¿es así como la quiere ver?
7. **Vehículos.** La demo carga marca, modelo y rango de años (sin motor ni versión). ¿Le alcanza así, o necesita el motor («Corolla 1.8») o la versión? ¿Tiene esa información por producto, o habría que cargarla? ¿Quién la cargaría?
8. **Papeles.** ¿La cotización debe llevar el nombre de la tienda, NIT, dirección y el nombre del cliente? ¿Necesita imprimir un comprobante de cada venta?
9. **Lo que falta para vender mañana.** Si mañana tuviera que vender solo con esto, ¿qué pantalla le falta? ¿Qué haría hoy en papel que aquí no puede?
10. **Transferencias.** ¿Alguien tiene que aprobar el pedido antes de que el origen lo envíe? ¿Quién puede cancelarlo? ¿El origen puede mandar menos de lo pedido? Cuando llega menos de lo enviado, ¿qué se hace con el faltante: se da por perdido (ajuste), vuelve al origen o se espera?
