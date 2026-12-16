# Manual del administrador

Para el dueño o gerente: dar de alta productos, registrar compras, importar desde Excel, mover mercadería entre sucursales, cerrar la caja, manejar usuarios y revisar la auditoría. Los nombres de menús y botones son los de la pantalla. Revisado el 2026-12-07 contra la rama `mvp/completo`. Lo que el vendedor hace en el mostrador está en [manual-vendedor.md](manual-vendedor.md); los términos, en [glosario.md](../glosario.md).

## 0. Entrar y ubicarse

- Tu usuario `admin` entra con contraseña y, siempre, con un **código de 6 dígitos** de la app autenticadora (verificación en dos pasos).
- **Primera vez:** el sistema pide cambiar la contraseña temporal («Cambiar contraseña», 12 caracteres o más) y luego «Activar verificación en dos pasos»: escanea el código QR (o escribe la clave a mano), escribe el código de 6 dígitos y pulsa **Activar**. Aparecen los **códigos de recuperación**: guárdalos fuera del teléfono y pulsa «Ya los guardé». Cada uno sirve una sola vez.
- Si pierdes el teléfono, en «Verificación en dos pasos» usa «Usar un código de recuperación».
- **Sucursal activa** (arriba a la derecha): las compras, ventas, cierres y transferencias trabajan en la sucursal elegida.
- **Inicio** muestra «Estado del sistema» (último respaldo, última verificación semanal, errores de las últimas 24 horas) y los pendientes del día.

![Pantalla de entrada](img/01-login.png)

### Antes de operar: Configuración

Menú **Configuración**. Sin esto el sistema no puede avisar bien el margen:

- **Margen mínimo global** y **Margen mínimo por categoría**. Cada producto usa un solo mínimo: manda el propio del producto, luego el de la categoría, luego el global.
- **Venta bajo el margen:** la casilla «Vender bajo el margen mínimo pide autorización». Apagada, la venta se registra y se alerta; encendida, la autoriza quien tiene permiso, con motivo.
- **Impuestos** (IVA e IT, con «Rige desde» y motivo) y **Tipo de cambio de referencia**: este último es solo de referencia, ningún cálculo lo usa todavía.
- **Reglas del negocio:** entre ellas «Hasta cuándo se puede anular una venta» (cualquier fecha, solo el día de hoy, o solo mientras la caja de ese día siga abierta). Cada cambio pide un motivo.

## 1. Alta de producto (alta guiada)

Menú **Productos** → formulario «Nuevo producto». Pide tener `producto.crear`, `precio.editar`, `margen.ver`, `compra.registrar_costo` y `stock.ajustar`; si falta alguno, la pantalla lo dice y debes pedírselo a otro administrador.

![Alta guiada de un producto](img/10-alta-producto.png)

1. **Datos:** Nombre, código interno (vacío: lo genera el sistema), Marca, Categoría, códigos adicionales con **Agregar código** (OEM, del proveedor, EAN), la sucursal del stock inicial y la **Ubicación** (elige una de la lista o «Ubicación nueva…»; hasta 60 caracteres). Cada producto tiene una sola ubicación por sucursal.
2. **Costo:** Precio de compra unitario, Cantidad inicial, y Flete, Aduana y Otros costos. El sistema reparte esos costos entre las unidades y muestra el «Costo unitario = compra + prorrateo».
3. **Precio:** elige «Por margen objetivo» o «Por precio». Opcional: «Margen mínimo propio». El sistema muestra el precio, el margen y el «Margen mínimo que aplica». Si el precio queda bajo el mínimo, **Crear producto** se bloquea.
4. Pulsa **Crear producto**. Queda con precio aprobado y con el stock inicial al costo real.

Para editar un producto, usa «Buscar un producto para editar» en la misma pantalla. Ahí también:

- **Precio de venta** (cambia con «Aprobar precio»): muestra el margen con el precio nuevo y, si queda bajo el mínimo, pide confirmar con «Sí, aprobar igual». Queda en la auditoría.
- **Cambiar ubicación en …** pide el motivo y, si hay stock, lo mueve y lo deja en el historial de movimientos.
- **Estado «Descontinuado»**: el producto deja de poder venderse y cotizarse; su stock e historial no cambian.

Un producto que entra por importación o compra sin precio queda como «Sin precio aprobado: el producto no se puede vender» hasta que lo apruebes aquí.

## 2. Compras con costos y prorrateo

Menú **Compra** (aparece solo si tu usuario tiene los permisos de compra en la sucursal activa).

![Compra con costos adicionales](img/11-compra.png)

1. Opcional: **Proveedor**.
2. En «Agregar repuesto a la compra» busca cada repuesto (**Enter** busca, **Enter** agrega). Por línea: **Cantidad**, **Costo unitario (Bs)** (mayor que 0) y **Ubicación** («La que ya tiene», otra de la lista o una nueva).
3. En **Costos adicionales** pulsa **Agregar costo adicional**: Tipo (Flete, Aduana u Otro), Importe (Bs) y Reparto (**Por valor** o **Por unidad**).
4. La columna de costo real por unidad muestra la vista previa: el flete y la aduana ya repartidos entre las unidades. Ejemplo: 2 unidades a 390 con flete de 300 por valor dan 540 por unidad.
5. Si falta algo, la lista «Para registrar la compra falta:» lo dice. Pulsa **Registrar compra** y confirma con **Sí, registrar**.

**Una compra registrada no se puede anular.** Al registrarla entra el stock en la sucursal activa, se recalcula el costo promedio y aparece «Compra registrada.» con el costo real por unidad. Todos los montos de esta pantalla son en bolivianos.

## 3. Importación desde Excel

Menú **Importación**. Es el camino principal para la primera carga.

![Importación: reporte de validación](img/12-importacion.png)

1. En «Subir archivo» pulsa **Descargar la plantilla** (`plantilla-productos.xlsx`) y llénala. Máximo 20 MB y 50.000 filas; sirve `.xlsx` o `.csv`. Cada fila con stock necesita ubicación y costo unitario mayor que 0. Los vehículos van en la hoja Compatibilidad.
2. Elige el archivo y la «Sucursal del stock inicial» (por defecto, la central). Pulsa **Validar archivo**: no se carga nada todavía.
3. Revisa el estado: «Validado: listo para aplicar» o «Con errores: corrige el archivo y súbelo de nuevo». La tabla «Incidencias por fila» dice la fila, la columna y qué pasa; filtra con «Solo errores» o «Solo advertencias».
4. Si el lote crea ubicaciones, marcas, categorías o vehículos nuevos, acéptalos con las casillas (o «Marcar todas» y «Aceptar todas las ubicaciones»). Hasta entonces **Aplicar lote** está deshabilitado.
5. Pulsa **Aplicar lote** y confirma con **Sí, aplicar**. Se crean los productos sin precio aprobado y entra el stock inicial. Verás el avance «Aplicando el lote: … de … filas».
6. **Revertir un lote aplicado:** al final de la pantalla, elige el lote, escribe el motivo y pulsa **Revertir lote**. Anula el stock inicial y descontinúa sus productos; solo se puede mientras esos productos no se hayan vendido ni movido. Requiere el permiso `importacion.revertir`.

Un archivo ya subido no se puede subir otra vez. Los códigos internos que ya existen se omiten con una advertencia.

## 4. Transferencias entre sucursales

Menú **Transferencias**. Estados: **Solicitada → Enviada, en tránsito → Recibida** o **Recibida con diferencia**. Solo se puede cancelar antes del envío.

![Lista y detalle de transferencias](img/13-transferencias.png)

- **Solicitar:** con la sucursal activa que **recibe**, pulsa **Solicitar transferencia**, elige «Se la pides a» (origen), agrega repuestos con cantidades y confirma con **Sí, solicitar**. Todavía no se mueve stock.
- **Enviar** (lo hace el origen): abre la transferencia, escribe cuántas unidades envías (menos de lo pedido, nunca más) y pulsa **Enviar mercadería** → **Sí, enviar**. Sale del origen al costo promedio y queda **en tránsito**: no se vende ni cuenta en ninguna sucursal.
- **Recibir** (lo hace el destino): escribe la cantidad que llegó por repuesto y, si el repuesto no tiene ubicación en la sucursal, elígela. Pulsa **Recibir mercadería** → **Sí, recibir**. Entra con el costo con que salió.
- **Diferencias:** si llegó menos, hay que escribir el motivo; el estado es «Recibida con diferencia» y lo faltante sigue en tránsito. En «Resolver la diferencia» elige **Reponer al origen**, **Dar de baja (pérdida)** o **Reclamar (queda pendiente)**, con unidades y motivo, y pulsa **Registrar resolución**. Cada resolución queda en el historial y no se deshace.
- **Cancelar:** «Cancelar transferencia» con motivo, solo mientras está Solicitada.

Los vendedores y almacenistas no operan transferencias salvo que les asignes esos permisos en «Roles y permisos».

## 5. Cierre de caja

Menú **Caja del día** (permiso `reporte.ver`; cerrar pide `caja.cerrar`).

![Caja del día](img/14-caja.png)

1. Elige la **Fecha** y la **Sucursal del reporte** y pulsa **Ver reporte**. El reporte solo lee.
2. Revisa el resumen (ventas completadas y anuladas, IVA, IT, ventas bajo el margen), la caja por forma de pago, las ventas del día y «Efectivo esperado en caja». Solo las devoluciones reintegradas en efectivo se restan.
3. Escribe el **Efectivo contado (Bs)**. Si hay diferencia, el motivo es obligatorio.
4. Pulsa **Cerrar caja** y confirma con **Sí, cerrar caja**.
5. El cierre no se edita: si hay un error, **Corregir cierre** registra otro cierre con motivo.
6. **Imprimir** abre el diálogo de impresión.

## 6. Usuarios y roles

![Usuarios](img/15-usuarios.png)

**Usuarios** (permiso `usuario.gestionar`):

- **Crear usuario:** usuario (3 a 32 caracteres), nombre completo, rol y sucursal. El sistema muestra la **contraseña temporal una sola vez**: entrégala en persona o por un canal cifrado, nunca por chat; la persona la cambia al entrar. «Ya la anoté» cierra el aviso.
- **Administrar:** asignar o quitar un rol (con motivo), **Desactivar** (con motivo; sus sesiones se cierran y se puede **Reactivar**), **Resetear contraseña** (pide tu propia contraseña; verifica antes por otro canal que lo pidió quien dice ser) y **Resetear verificación en dos pasos** (borra su app y sus códigos; tendrá que activarla de nuevo).
- Nadie se desactiva a sí mismo ni deja a la tienda sin administrador. El rol de administrador no se da desde la pantalla: se da desde el servidor con `create-user` ([runbook de operación](../runbooks/runbook-operacion.md)). Conviene tener dos administradores.

**Roles y permisos** (permiso `rol.gestionar`): una matriz con un rol por columna. El rol de administrador está bloqueado. Para cambiar un rol pulsa «Editar permisos de …», marca o desmarca, escribe el **motivo**, **Guardar cambios** y confirma con **Sí, guardar**. El cambio vale para todos los usuarios de ese rol en su próxima acción. Los roles marcados «Sin confirmar por el dueño» son provisionales.

**Atributos** (menú **Atributos**): define las características que se piden al cargar un repuesto (material, largo, lado…), sin tocar código.

## 7. Auditoría

Menú **Auditoría** (permiso `auditoria.ver`): quién hizo qué y cuándo, lo más nuevo primero.

![Auditoría con filtros](img/16-auditoria.png)

- Filtros: Usuario, Acción, Entidad, Identificador de la entidad, Desde y Hasta; pulsa **Filtrar** o **Quitar filtros**.
- Columnas: Fecha y hora, Usuario, Acción, Entidad y Detalle. **Ver detalle de …** muestra el motivo, el «Antes» y el «Después», quién autorizó y el código de la petición.
- **Ver más eventos** carga los anteriores.
- Por seguridad no se muestran costos, márgenes ni claves.
- Los eventos de seguridad (reseteos, intentos fallidos de ingreso) aparecen con la marca «Seguridad».

## Cuando algo sale mal

Ver el [runbook de operación](../runbooks/runbook-operacion.md): arranque, respaldo y restauración, anulación de una venta y recuperación de un administrador bloqueado.
