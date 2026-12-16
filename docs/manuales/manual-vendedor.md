# Manual del vendedor de mostrador

Para quien atiende en el mostrador: buscar un repuesto, venderlo, cotizar y devolver. Todo se hace en el navegador de la PC. Los nombres de botones y menús son los de la pantalla. Revisado el 2026-12-07 contra la rama `mvp/completo`.

## 1. Entrar

Abre la dirección del sistema, escribe tu **Usuario** y tu **Contraseña** y pulsa **Entrar**. La primera vez el sistema te pide cambiar la contraseña temporal (12 caracteres o más). Arriba a la derecha elige la **Sucursal activa** si tienes más de una: la venta descuenta stock de esa sucursal. Para terminar, pulsa **Salir**.

![Pantalla de entrada](img/01-login.png)

El menú de la izquierda solo muestra lo que tu usuario puede hacer. Atajos que funcionan desde cualquier pantalla del mostrador: **F2** Venta rápida, **F3** Buscar repuestos, **F4** Cotización.

## 2. Buscar un repuesto

Menú **Buscar repuestos** (F3). El cursor ya está en «Buscar por código, nombre o vehículo».

- **Por código:** sirve el código interno, el OEM o el del proveedor, con o sin espacios y guiones. Ejemplo: `90915 yzze1`.
- **Por nombre:** escribe parte del nombre.
- **Por vehículo:** escribe el vehículo y el repuesto, por ejemplo `corolla 2010 filtro aceite`. Arriba aparece «Vehículo: …» y cada resultado compatible dice «Compatible».
- Pulsa **Enter** para buscar. **Esc** o **Limpiar** borran la búsqueda.

![Resultados de la búsqueda](img/02-buscar.png)

Cada tarjeta muestra el nombre, el precio, el código, la insignia de stock y una tabla **Sucursal / Cantidad / Ubicación**. La ubicación (estante o pasillo) es donde está la pieza en esa sucursal. En otras sucursales ves la cantidad y, según tu permiso, «Sin permiso» en lugar de la ubicación.

- **«Sin stock en ninguna sucursal»:** debajo aparece solo la lista **Equivalentes con stock**, marcados «Idéntico al buscado» o «Alternativo al buscado», con la sucursal, la cantidad y la ubicación de cada uno.
- **«Precio pendiente: no se puede vender»:** el repuesto existe pero el dueño todavía no aprobó su precio. No puedes agregarlo a una venta.
- Los resultados se dividen en **Coincidencias** y **Parecidos**. Si hay más, pulsa **Cargar más**.

## 3. Vender

Menú **Venta rápida** (F2). Todo se puede hacer sin mouse:

1. En «Agregar repuesto» escribe el código, el OEM o el nombre y pulsa **Enter**.
2. Con **↑ ↓** elige un resultado y pulsa **Enter** otra vez: se agrega a la venta.
3. Repite para cada repuesto. Con **Tab** llegas a la **Cantidad** de cada línea. Para sacar una línea, pulsa **Quitar** junto a ella.
4. A la derecha, el bloque **Cobro** muestra el **Total**. Elige la **Forma de pago** (Efectivo, QR, Transferencia o Tarjeta). «Monto recibido (Bs)» ya trae el total; si el cliente paga con más, escribe lo recibido y el sistema calcula el cambio.
5. Si ya tienes la factura física, escribe su número en «N.º de factura física (opcional)». El sistema no emite factura.
6. Pulsa **F9** o el botón **Cobrar (F9)**.

![Venta rápida con tres repuestos](img/03-venta.png)

Al cobrar ves «Venta N.º … registrada. Cambio: Bs …». La lista queda vacía y el cursor vuelve a «Agregar repuesto» para el cliente siguiente.

![Venta registrada](img/04-venta-cobrada.png)

### Alerta de margen

La alerta sale de la respuesta del sistema al cobrar; tú no calculas nada. Hay dos casos:

- **Aviso:** «Atención: la venta N.º … quedó bajo el margen mínimo. Queda registrada para revisión.» La venta se hizo y un administrador la revisa.
- **Necesita autorización:** «La venta queda bajo el margen mínimo y necesita la autorización de un administrador.» No se cobra. Pulsa **Guardar como cotización**: un administrador la convierte en venta desde su sesión. Si tu usuario tiene el permiso `venta.bajo_margen`, el sistema abre «Autorizar venta bajo el margen»: escribe el **Motivo** y pulsa **Autorizar y cobrar**. El motivo queda en la auditoría.

### PIN del vendedor

Hoy la venta queda a nombre del usuario que inició sesión. **El PIN del vendedor y las estaciones compartidas no están en la pantalla web** [VERIFICAR con el dueño: decisión D-06 pendiente de construir]. Por eso no hay un PIN de administrador en el mostrador: la autorización se hace con la cotización de arriba.

## 4. Cotizar

Menú **Cotización** (F4). Se arma igual que una venta: **Enter** busca, **Enter** agrega, **F9** guarda (o **Guardar cotización**). Queda con un número, la fecha y «Válida hasta el …».

![Cotización lista para imprimir](img/05-cotizacion.png)

- **Imprimir** abre el diálogo de impresión del navegador. El documento dice «Precios en bolivianos. No es una factura.»
- Si el cliente vuelve, abre la cotización con **Abrir N.º …** (lista «Cotizaciones de la sucursal»), elige la forma de pago y pulsa **Convertir en venta**.

## 5. Devolver

Menú **Anular o devolver**. Solo aparece si tu usuario tiene permiso de devolver o anular; si no, pide a un administrador.

1. Escribe el **N.º de venta** y pulsa **Buscar venta** (o Enter).
2. En **Devolver**: elige el «Repuesto que se devuelve», la «Cantidad», la «Forma de reintegro» y escribe el «Motivo de la devolución».
3. Pulsa **Registrar devolución** y confirma con **Sí, devolver**. Ves «Devolución registrada: Bs … a reintegrar.»

![Devolución de una venta](img/06-devolucion.png)

El repuesto vuelve al stock de la sucursal de la venta, en su ubicación. Se devuelve un repuesto por vez. Una venta no se borra: la anulación (**Anular venta**, con motivo) la deja marcada como anulada, y una venta que ya tiene devoluciones no se anula.

## Si algo no funciona

| Qué ves | Qué hacer |
|---|---|
| «Elige la sucursal activa para continuar.» | Elige la sucursal arriba a la derecha |
| «No tienes permiso para usar esta pantalla.» | Pide el permiso al administrador |
| «Agrega al menos un repuesto.» | La lista está vacía |
| Un aviso de stock insuficiente al cobrar | Alguien pudo vender la pieza mientras armabas la venta: vuelve a buscarla y revisa la cantidad [VERIFICAR el texto exacto del aviso] |
| «Cobrar» queda fuera de la pantalla | Reduce el zoom del navegador (por debajo de 1280 px de ancho útil la venta pasa a una columna) |
