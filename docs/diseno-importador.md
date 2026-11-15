# Diseño del importador de productos y stock inicial

Sin código. Depende de ADR-027 y del kardex del HITO 5. Usa la plantilla `docs/plantillas/plantilla-productos.xlsx`. Las tareas están en `docs/plan-importador.md`.

## Flujo

1. **Subir** el archivo (Excel o CSV), con permiso `importacion.ejecutar`. Se guarda su hash: el mismo archivo no se aplica dos veces.
2. **Validar en seco.** Se revisa todo sin escribir datos del negocio y se crea el lote en estado `VALIDADO` o `CON_ERRORES`.
3. **Reporte por fila**, en pantalla y descargable: número de fila, estado (OK, error, advertencia), campo y motivo en lenguaje simple.
4. **Confirmar**, solo si no hay errores. Muestra el resumen: productos nuevos, actualizados, stock y total valorizado.
5. **Aplicar en una transacción:** todo o nada.
6. **Revertir el lote**, si corresponde (abajo).

Estados del lote: `VALIDADO`, `CON_ERRORES`, `APLICADO`, `REVERTIDO`.

## Reglas por fila

| Campo | Regla |
|---|---|
| Código interno, OEM o proveedor | Al menos uno. El interno no se repite en el archivo ni contra la base |
| Nombre | Obligatorio |
| Marca, categoría | Si no existen, se listan para que el admin las cree o las acepte al confirmar |
| Vehículos compatibles | Formato exacto `Marca, Modelo, años`, con `años` como `AAAA` o `AAAA-AAAA`, y `;` entre vehículos. Si no se reconoce: advertencia, no error. También pueden venir en la hoja opcional `Compatibilidad` (código del producto, marca, modelo, año desde, año hasta), un vehículo por fila; las dos fuentes se suman y un repetido cuenta una vez |
| Ubicación | **Obligatoria.** Sin ubicación no hay stock. Una sola por producto y sucursal |
| Cantidad | Entero mayor o igual a 0 |
| Costo unitario de compra | **Obligatorio y mayor que 0.** Sin costo no se carga stock |
| Moneda | BOB o USD. En USD exige tipo de cambio vigente; se guardan el importe y la tasa originales |
| Filas `EJEMPLO` | Error: no se cargan |

Todo el dinero es `numeric`, nunca float. Si un producto ya existe, la fila no crea stock duplicado: se informa.

## Aplicación

- Crea o actualiza productos y códigos.
- El stock entra como movimiento `INVENTARIO_INICIAL` del kardex, con usuario, fecha, motivo, ubicación y costo. Nunca se edita un saldo.
- Una sola auditoría por lote, con el conteo; el detalle queda en las filas del lote.
- Los costos solo se muestran con `producto.ver_costo`. El reporte descargable sigue la misma regla.

## Reversión

- Disponible solo si **ningún producto del lote tuvo movimientos posteriores**. Si los tuvo, se rechaza e indica cuáles.
- No borra nada del kardex: aplica **movimientos inversos**, con motivo y usuario.
- Los productos creados por el lote quedan DESCONTINUADOS, porque los productos no se borran.
- Permiso propio y auditoría.

## Límites

Hasta 50.000 filas y 20 MB [SUPUESTO]. Se procesa por partes para no retener la base durante la validación; la transacción de aplicación es única.

## Tests

- Archivo con 3 filas malas de 1.000: el reporte trae exactamente esas 3 y no se aplica nada.
- El mismo archivo corregido: se aplican las 1.000.
- Fila sin costo o con costo 0: error. Fila sin ubicación: error.
- Moneda inválida; USD sin tipo de cambio.
- Código interno repetido en el archivo y contra la base; OEM repetido permitido.
- Fila `EJEMPLO` rechazada.
- El mismo archivo, dos veces: el segundo se rechaza.
- Falla a mitad de la aplicación: no queda nada escrito.
- Saldo igual a la suma de movimientos después de aplicar y de revertir.
- Revertir con un movimiento posterior: rechazado.
- Empleado sin permiso: 403. Reporte sin `producto.ver_costo`: sin costos.
- Concurrencia: dos aplicaciones del mismo lote, una gana.

## Estimación

| Parte | Días-persona |
|---|---|
| Lectura, validación y reporte por fila | 1 – 1,5 |
| Lote, estados y descarga del reporte | 0,5 – 1 |
| Aplicación transaccional con kardex | 1 – 1,5 |
| Reversión por movimientos inversos | 1 – 1,5 |
| Pantallas | 0,5 – 1 |
| **Total** | **4 – 6,5** [estimación, sin medir] |

La ruta urgente lo estimaba en 2–3 días y posponía la reversión. Con la reversión, sube.
